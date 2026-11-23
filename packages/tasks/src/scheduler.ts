import { AsyncTask, SimpleIntervalJob } from 'toad-scheduler';
import PQueue from 'p-queue';
import type { SnapshotStore, RunLog } from './types';
import type { TaskDefinition, TaskRun } from './types';

export interface SchedulerDeps<Cause extends string> {
  store: SnapshotStore;
  runLog: RunLog<Cause>;
  classify: (err: unknown) => { cause: Cause; detail?: unknown };
  now: () => Date;
  concurrency: number;
  drainMs?: number;
  onSuccess?: (run: TaskRun<Cause>) => void;
  onSlow?: (run: TaskRun<Cause>, expectedMs: number) => void;
}

export interface PreparedTasks {
  readonly taskIds: readonly string[];
}

export interface Scheduler {
  /** Builds a single-use inactive batch; it does not start timers or runOnStart work. */
  prepare(definitions: TaskDefinition[]): PreparedTasks;
  /** Stops future ticks for these tasks and aborts their current executions. */
  quiesce(taskIds: readonly string[]): void;
  /** Waits for callbacks currently in flight; quiesce first to prevent later runs. */
  drain(taskIds: readonly string[], timeoutMs?: number): Promise<boolean>;
  /** Installs a prepared batch after displaced tasks have been quiesced and drained. */
  replace(prepared: PreparedTasks, removeTaskIds?: readonly string[]): void;
  stop(): Promise<void>;
}

interface TaskInvocation {
  state: 'queued' | 'running';
  queueController: AbortController;
  executionController: AbortController;
  completion: Promise<void>;
}

interface TaskHandle {
  definition: TaskDefinition;
  job: SimpleIntervalJob;
  retired: boolean;
  inFlight: Set<TaskInvocation>;
  consecutiveFailures: number;
  waitingUntil: number;
}

export function createScheduler<Cause extends string>(
  definitions: TaskDefinition[],
  deps: SchedulerDeps<Cause>,
): Scheduler {
  const queue = new PQueue({ concurrency: deps.concurrency });
  const handles = new Map<string, TaskHandle>();
  const preparedBatches = new WeakMap<PreparedTasks, TaskHandle[]>();
  let stopping = false;

  function createHandle(definition: TaskDefinition): TaskHandle {
    const taskId = definition.key.taskId;
    let handle!: TaskHandle;

    const task = new AsyncTask(taskId, async () => {
      if (stopping || handle.retired) return;
      if (deps.now().getTime() < handle.waitingUntil) return;

      const startedAt = deps.now();
      const invocation: TaskInvocation = {
        state: 'queued',
        queueController: new AbortController(),
        executionController: new AbortController(),
        completion: Promise.resolve(),
      };
      handle.inFlight.add(invocation);

      function registrar(extra: Partial<TaskRun<Cause>>) {
        const run: TaskRun<Cause> = {
          taskId,
          startedAt,
          durationMs: Math.max(0, deps.now().getTime() - startedAt.getTime()),
          outcome: extra.outcome ?? 'success',
          ...extra,
        };
        deps.runLog.record(run);
        if (run.outcome === 'success') {
          deps.onSuccess?.(run);
          if (run.durationMs > definition.expectedDurationMs) {
            deps.onSlow?.(run, definition.expectedDurationMs);
          }
        }
      }

      function recordFailure(error: unknown) {
        handle.consecutiveFailures++;
        if (
          handle.consecutiveFailures >= definition.failurePolicy.maxAttempts
        ) {
          handle.waitingUntil =
            deps.now().getTime() + definition.failurePolicy.cooldownMs;
        }
        const { cause, detail } = deps.classify(error);
        registrar({ outcome: 'failure', cause, detail });
      }

      function recordAborted() {
        registrar({ outcome: 'aborted' });
      }

      invocation.completion = queue
        .add(
          async () => {
            invocation.state = 'running';
            if (handle.retired) {
              recordAborted();
              return;
            }

            try {
              const data = await definition.run(
                invocation.executionController.signal,
              );
              if (
                handle.retired ||
                invocation.executionController.signal.aborted
              ) {
                recordAborted();
                return;
              }

              deps.store.set(definition.key, data);
              handle.consecutiveFailures = 0;
              handle.waitingUntil = 0;
              registrar({ outcome: 'success' });
            } catch (error) {
              if (
                handle.retired ||
                invocation.executionController.signal.aborted
              ) {
                recordAborted();
              } else {
                recordFailure(error);
              }
            }
          },
          { signal: invocation.queueController.signal },
        )
        .catch((error: unknown) => {
          if (
            handle.retired ||
            invocation.queueController.signal.aborted ||
            invocation.executionController.signal.aborted
          ) {
            recordAborted();
          } else {
            recordFailure(error);
          }
        })
        .finally(() => {
          handle.inFlight.delete(invocation);
        });

      await invocation.completion;
    });

    handle = {
      definition,
      job: new SimpleIntervalJob(
        {
          milliseconds: definition.everyMs,
          runImmediately: definition.runOnStart,
        },
        task,
        { preventOverrun: true, id: taskId },
      ),
      retired: false,
      inFlight: new Set(),
      consecutiveFailures: 0,
      waitingUntil: 0,
    };

    return handle;
  }

  function prepare(batchDefinitions: TaskDefinition[]): PreparedTasks {
    if (stopping) throw new Error('Cannot prepare tasks after scheduler stop');

    const ids = new Set<string>();
    const batch = batchDefinitions.map((definition) => {
      const id = definition.key.taskId;
      if (ids.has(id)) throw new Error(`Duplicate task ID in batch: ${id}`);
      ids.add(id);
      return createHandle(definition);
    });
    const prepared: PreparedTasks = Object.freeze({
      taskIds: Object.freeze(
        batch.map((handle) => handle.definition.key.taskId),
      ),
    });
    preparedBatches.set(prepared, batch);
    return prepared;
  }

  function quiesce(taskIds: readonly string[]): void {
    for (const taskId of taskIds) {
      const handle = handles.get(taskId);
      if (!handle) continue;

      handle.retired = true;
      handle.job.stop();
      for (const invocation of handle.inFlight) {
        if (invocation.state === 'queued') {
          invocation.queueController.abort();
        } else {
          // Do not abort PQueue's signal while running: it would release the
          // concurrency slot before work that ignores cancellation settles.
          invocation.executionController.abort();
        }
      }
    }
  }

  async function drain(
    taskIds: readonly string[],
    timeoutMs = deps.drainMs ?? 2000,
  ): Promise<boolean> {
    const pending = taskIds.flatMap((taskId) =>
      [...(handles.get(taskId)?.inFlight ?? [])].map(
        (invocation) => invocation.completion,
      ),
    );
    if (pending.length === 0) return true;

    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.allSettled(pending).then(() => true),
        new Promise<boolean>((resolve) => {
          timeout = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
        }),
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }

  function replace(
    prepared: PreparedTasks,
    removeTaskIds: readonly string[] = [],
  ): void {
    if (stopping) throw new Error('Cannot replace tasks after scheduler stop');
    const batch = preparedBatches.get(prepared);
    if (!batch)
      throw new Error('Prepared task batch is invalid or already used');

    const replacedIds = new Set([
      ...removeTaskIds,
      ...batch.map((handle) => handle.definition.key.taskId),
    ]);
    for (const taskId of replacedIds) {
      const current = handles.get(taskId);
      if (current && (!current.retired || current.inFlight.size > 0)) {
        throw new Error(
          `Task ${taskId} must be quiesced and drained before replacement`,
        );
      }
    }

    preparedBatches.delete(prepared);
    for (const taskId of replacedIds) handles.delete(taskId);
    for (const handle of batch) {
      handles.set(handle.definition.key.taskId, handle);
    }
    for (const handle of batch) handle.job.start();
  }

  const initial = prepare(definitions);
  replace(initial);

  return {
    prepare,
    quiesce,
    drain,
    replace,
    async stop() {
      stopping = true;
      const taskIds = [...handles.keys()];
      quiesce(taskIds);
      await drain(taskIds, deps.drainMs ?? 2000);
    },
  };
}
