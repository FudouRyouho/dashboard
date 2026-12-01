import { afterEach, expect, test, vi } from 'vitest';
import {
  createScheduler,
  type RunLog,
  type Scheduler,
  type SchedulerDeps,
  type Snapshot,
  type SnapshotKey,
  type SnapshotStore,
  type TaskDefinition,
  type TaskRun,
} from '.';

const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const until = (ready: () => boolean) =>
  vi.waitFor(() => expect(ready()).toBe(true), { interval: 5, timeout: 1000 });

const createDeps = (concurrency: number) => {
  const snapshots = new Map<string, Snapshot<unknown>>();
  const runs = new Map<string, TaskRun<string>[]>();
  const store: SnapshotStore = {
    get<T>(key: SnapshotKey<T>) {
      return snapshots.get(key.taskId) as Snapshot<T> | undefined;
    },
    set<T>(key: SnapshotKey<T>, data: NoInfer<T>) {
      snapshots.set(key.taskId, { data, obtainedAt: new Date() });
    },
  };
  const runLog: RunLog<string> = {
    record(run) {
      const taskRuns = runs.get(run.taskId) ?? [];
      taskRuns.push(run);
      runs.set(run.taskId, taskRuns);
    },
    last(taskId) {
      return runs.get(taskId)?.at(-1);
    },
    forTask(taskId) {
      return [...(runs.get(taskId) ?? [])];
    },
    list(taskId, { from, to }) {
      return (runs.get(taskId) ?? []).filter(
        (run) => run.startedAt >= from && run.startedAt <= to,
      );
    },
  };

  const deps: SchedulerDeps<string> = {
    store,
    runLog,
    classify: () => ({ cause: 'test-failure' }),
    now: () => new Date(),
    concurrency,
    drainMs: 50,
  };

  return { deps, snapshots, runLog };
};

const makeTask = (
  taskId: string,
  run: TaskDefinition<number>['run'],
  options: {
    everyMs?: number;
    runOnStart?: boolean;
    failurePolicy?: { maxAttempts: number; cooldownMs: number };
  } = {},
): TaskDefinition<number> => ({
  key: { taskId },
  everyMs: options.everyMs ?? 60_000,
  runOnStart: options.runOnStart ?? true,
  failurePolicy: options.failurePolicy ?? { maxAttempts: 3, cooldownMs: 100 },
  expectedDurationMs: 10_000,
  run,
});

let schedulers: Scheduler[] = [];

afterEach(async () => {
  const active = schedulers;
  schedulers = [];
  await Promise.all(active.map((scheduler) => scheduler.stop()));
  vi.useRealTimers();
});

test('prepared tasks stay inactive until replaced and drain waits for callback settlement', async () => {
  const d = createDeps(1);
  let scheduler: Scheduler | undefined;
  let drainResult: Promise<boolean> | undefined;
  let drainResolved = false;
  let resolvedInsideSuccessHook: boolean | undefined;
  let executions = 0;

  scheduler = createScheduler<string>([], {
    ...d.deps,
    onSuccess: ({ taskId }) => {
      if (taskId !== 'prepared') return;
      drainResult = scheduler!.drain(['prepared'], 1000).then((drained) => {
        drainResolved = true;
        return drained;
      });
      resolvedInsideSuccessHook = drainResolved;
    },
  });
  schedulers.push(scheduler);

  const prepared = scheduler.prepare([
    makeTask('prepared', async () => {
      executions++;
      return 7;
    }),
  ]);

  expect(executions).toBe(0);
  expect(d.runLog.forTask('prepared')).toHaveLength(0);
  scheduler.replace(prepared);
  await until(() => drainResolved);

  expect(await drainResult).toBe(true);
  expect(resolvedInsideSuccessHook).toBe(false);
  expect(executions).toBe(1);
  expect(d.snapshots.get('prepared')?.data).toBe(7);
  expect(d.runLog.last('prepared')?.outcome).toBe('success');
});

test('retired abort-ignoring work keeps its slot and cannot publish before replacement', async () => {
  const d = createDeps(1);
  const started = deferred();
  const release = deferred<number>();
  let active = 0;
  let peak = 0;
  let aborted = false;
  let oldSuccesses = 0;
  let queuedRuns = 0;

  const oldTask = makeTask('old', async (signal) => {
    active++;
    peak = Math.max(peak, active);
    signal.addEventListener('abort', () => (aborted = true), { once: true });
    started.resolve();
    try {
      return await release.promise;
    } finally {
      active--;
    }
  });
  const queuedTask = makeTask('queued', async () => {
    active++;
    peak = Math.max(peak, active);
    queuedRuns++;
    try {
      return 2;
    } finally {
      active--;
    }
  });
  const scheduler = createScheduler<string>([oldTask, queuedTask], {
    ...d.deps,
    onSuccess: ({ taskId }) => {
      if (taskId === 'old') oldSuccesses++;
    },
  });
  schedulers.push(scheduler);

  await started.promise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  const prepared = scheduler.prepare([
    makeTask('old', async () => 3, { runOnStart: false }),
  ]);

  scheduler.quiesce(['old']);
  expect(aborted).toBe(true);
  expect(await scheduler.drain(['old'], 10)).toBe(false);
  expect(() => scheduler.replace(prepared)).toThrow();
  expect(queuedRuns).toBe(0);

  release.resolve(1);
  expect(await scheduler.drain(['old'], 1000)).toBe(true);
  await until(() => queuedRuns === 1);
  expect(d.runLog.last('old')?.outcome).toBe('aborted');
  expect(d.snapshots.has('old')).toBe(false);
  expect(oldSuccesses).toBe(0);
  expect(peak).toBe(1);

  scheduler.replace(prepared);
});

test('stop settles queued callbacks as aborted without running them', async () => {
  const d = createDeps(1);
  const started = deferred();
  let queuedRuns = 0;
  const running = makeTask('running', async (signal) => {
    started.resolve();
    await new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), {
        once: true,
      });
    });
    return 1;
  });
  const queued = makeTask('queued-stop', async () => {
    queuedRuns++;
    return 2;
  });
  const scheduler = (schedulers[0] = createScheduler<string>(
    [running, queued],
    d.deps,
  ));

  await started.promise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  await scheduler.stop();

  expect(queuedRuns).toBe(0);
  expect(d.runLog.last('running')?.outcome).toBe('aborted');
  expect(d.runLog.last('queued-stop')?.outcome).toBe('aborted');
  expect(d.snapshots.has('running')).toBe(false);
  expect(d.snapshots.has('queued-stop')).toBe(false);
});

test('replacing one task preserves the unaffected task interval phase', async () => {
  vi.useFakeTimers();
  const d = createDeps(2);
  let unaffectedRuns = 0;
  let previousRuns = 0;
  let replacementRuns = 0;
  const scheduler = createScheduler<string>(
    [
      makeTask('unaffected', async () => ++unaffectedRuns, {
        everyMs: 100,
        runOnStart: false,
      }),
      makeTask('replace-me', async () => ++previousRuns, {
        everyMs: 5000,
        runOnStart: false,
      }),
    ],
    d.deps,
  );
  schedulers.push(scheduler);

  await vi.advanceTimersByTimeAsync(50);
  const prepared = scheduler.prepare([
    makeTask('replace-me', async () => ++replacementRuns, {
      everyMs: 5000,
      runOnStart: true,
    }),
  ]);
  scheduler.quiesce(['replace-me']);
  expect(await scheduler.drain(['replace-me'], 100)).toBe(true);
  scheduler.replace(prepared);
  await vi.advanceTimersByTimeAsync(0);
  expect(replacementRuns).toBe(1);

  await vi.advanceTimersByTimeAsync(50);
  expect(unaffectedRuns).toBe(1);
  expect(previousRuns).toBe(0);
});

test('prepared batches are scheduler-owned and single-use; removal preserves untouched runOnStart', async () => {
  const d = createDeps(2);
  let untouchedRuns = 0;
  const scheduler = createScheduler<string>(
    [
      makeTask('untouched', async () => ++untouchedRuns, {
        everyMs: 60_000,
        runOnStart: true,
      }),
      makeTask('remove-only', async () => 1, {
        everyMs: 60_000,
        runOnStart: false,
      }),
    ],
    d.deps,
  );
  schedulers.push(scheduler);
  const other = createScheduler<string>([], createDeps(1).deps);
  schedulers.push(other);

  await until(() => untouchedRuns === 1);
  const foreign = other.prepare([]);
  expect(() => scheduler.replace(foreign)).toThrow(
    'Prepared task batch is invalid or already used',
  );

  const removal = scheduler.prepare([]);
  scheduler.quiesce(['remove-only']);
  expect(await scheduler.drain(['remove-only'], 1000)).toBe(true);
  scheduler.replace(removal, ['remove-only']);
  expect(() => scheduler.replace(removal, ['remove-only'])).toThrow(
    'Prepared task batch is invalid or already used',
  );
  expect(untouchedRuns).toBe(1);

  const readded = scheduler.prepare([
    makeTask('remove-only', async () => 2, {
      everyMs: 60_000,
      runOnStart: false,
    }),
  ]);
  scheduler.replace(readded);
  expect(untouchedRuns).toBe(1);
});

test('stop remains bounded and suppresses late success from abort-ignoring work', async () => {
  const d = createDeps(1);
  const started = deferred();
  const release = deferred<number>();
  const scheduler = createScheduler<string>(
    [
      makeTask('stop-late', async (signal) => {
        signal.addEventListener('abort', () => {}, { once: true });
        started.resolve();
        return await release.promise;
      }),
    ],
    { ...d.deps, now: () => new Date(0), drainMs: 20 },
  );
  schedulers.push(scheduler);

  await started.promise;
  await scheduler.stop();
  expect(d.runLog.last('stop-late')).toBeUndefined();

  release.resolve(9);
  await until(() => d.runLog.last('stop-late')?.outcome === 'aborted');
  expect(d.runLog.forTask('stop-late')).toHaveLength(1);
  expect(d.snapshots.has('stop-late')).toBe(false);
});

test('replacing another task preserves an unaffected task cooldown', async () => {
  vi.useFakeTimers();
  const d = createDeps(2);
  let coolingRuns = 0;
  const scheduler = createScheduler<string>(
    [
      makeTask(
        'cooling',
        async () => {
          coolingRuns++;
          throw new Error('failure');
        },
        {
          everyMs: 10,
          runOnStart: false,
          failurePolicy: { maxAttempts: 1, cooldownMs: 100 },
        },
      ),
      makeTask('changed', async () => 1, {
        everyMs: 1000,
        runOnStart: false,
      }),
    ],
    d.deps,
  );
  schedulers.push(scheduler);

  await vi.advanceTimersByTimeAsync(10);
  expect(coolingRuns).toBe(1);
  await vi.advanceTimersByTimeAsync(30);
  const prepared = scheduler.prepare([
    makeTask('changed', async () => 2, {
      everyMs: 1000,
      runOnStart: false,
    }),
  ]);
  scheduler.quiesce(['changed']);
  expect(await scheduler.drain(['changed'], 100)).toBe(true);
  scheduler.replace(prepared);

  await vi.advanceTimersByTimeAsync(69);
  expect(coolingRuns).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(coolingRuns).toBe(2);
});
