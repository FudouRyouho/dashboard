import type { Integration } from '@dashboard/integrations';
import type { Scheduler, TaskDefinition } from '@dashboard/tasks';
import type { RegistryEntry } from '../bootstrap/integrations';
import type { RuntimeConfig } from '../bootstrap/runtime-config';
import { createTaskDefinitions } from '../tasks/create-task-definitions';

export type RuntimeApplyError =
  'apply_failed' | 'drain_timeout' | 'load_failed' | 'prepare_failed';

/** Signals that reconciliation was rejected after shutdown began. */
export class RuntimeManagerStoppingError extends Error {
  constructor() {
    super('Runtime manager is stopping');
    this.name = 'RuntimeManagerStoppingError';
  }
}

export interface RuntimeStatus {
  /** Request revisions are process-local; they are not database versions. */
  desiredRevision: number;
  appliedRevision: number;
  pending: boolean;
  /** Only safe codes are exposed, never provider errors or configuration. */
  lastError: RuntimeApplyError | null;
}

export interface RuntimeRequestLease {
  readonly integrations: Integration[];
  /** Idempotent; after release the caller must not use the leased integrations. */
  release: () => void;
}

export interface RuntimeManager {
  readonly status: RuntimeStatus;
  readonly integrations: Integration[];
  /** Returns no lease while integration admission is closed or shutdown has begun. */
  acquireRequest(): RuntimeRequestLease | undefined;
  /** Reloads persisted desired state and retries application; never schedules retries. */
  reconcile(): Promise<RuntimeStatus>;
  /** Rejects new requests, settles accepted reconciliation, then stops the scheduler. */
  stop(): Promise<void>;
}

export interface RuntimeManagerDeps {
  /** Must describe the integration tasks already installed in scheduler. */
  initialConfig: RuntimeConfig;
  scheduler: Scheduler;
  loadConfig: () => Promise<RuntimeConfig>;
  drainMs?: number;
}

// Exclude storage timestamps: rewriting an otherwise identical row must not
// reset task cooldown, interval phase, or runOnStart state.
function integrationIdentity({ row, integration }: RegistryEntry): string {
  // Integration.baseUrl is protected. Match its constructor exactly: URL's
  // protocol/hostname, explicit port over URL port, no path/query/fragment.
  // The normalized external URL, unlike baseUrl, is publicly exposed.
  const url = new URL(row.url);
  const port = row.port ?? url.port;
  const base = `${url.protocol}//${url.hostname}`;
  const endpoint = port ? `${base}:${port}` : base;
  return JSON.stringify([
    row.id,
    row.kind,
    row.name,
    endpoint,
    integration.publicIntegration.url,
    row.apiKey,
    row.username,
    row.password,
  ]);
}

function describe(config: RuntimeConfig): Map<string, string> {
  const owners = new Map<string, string>();
  for (const entry of config.registry) {
    // Use the existing definition builder to associate IDs with their owner;
    // do not parse IDs or duplicate capability/task naming rules here.
    for (const task of createTaskDefinitions(
      [entry],
      config.policiesByIntegration,
    )) {
      const id = task.key.taskId;
      if (owners.has(id)) throw new Error('Duplicate runtime task');
      owners.set(id, integrationIdentity(entry));
    }
  }

  const descriptions = new Map<string, string>();
  for (const task of config.taskDefinitions) {
    const id = task.key.taskId;
    if (!owners.has(id) || descriptions.has(id)) {
      throw new Error('Invalid runtime task ownership');
    }
    descriptions.set(
      id,
      JSON.stringify([
        owners.get(id),
        task.everyMs,
        task.runOnStart,
        task.expectedDurationMs,
        task.failurePolicy.maxAttempts,
        task.failurePolicy.cooldownMs,
      ]),
    );
  }
  if (descriptions.size !== owners.size) {
    throw new Error('Missing runtime task definition');
  }
  return descriptions;
}

/** Owns integration task reconciliation; unrelated scheduler tasks remain untouched. */
export function createRuntimeManager(deps: RuntimeManagerDeps): RuntimeManager {
  let applied = deps.initialConfig;
  let appliedDescriptions = describe(applied);
  const retired = new Set<string>();
  let status: RuntimeStatus = {
    desiredRevision: 0,
    appliedRevision: 0,
    pending: false,
    lastError: null,
  };
  let tail: Promise<unknown> = Promise.resolve();
  let stopping: Promise<void> | undefined;
  let admissionClosed = false;
  const requests = new Set<symbol>();
  const requestDrainWaiters = new Set<() => void>();

  async function drainRequests(): Promise<boolean> {
    if (requests.size === 0) return true;
    let onDrained!: () => void;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const drained = new Promise<boolean>((resolve) => {
      onDrained = () => resolve(true);
      requestDrainWaiters.add(onDrained);
    });
    try {
      return await Promise.race([
        drained,
        new Promise<boolean>((resolve) => {
          timeout = setTimeout(
            () => resolve(false),
            Math.max(0, deps.drainMs ?? 2000),
          );
        }),
      ]);
    } finally {
      requestDrainWaiters.delete(onDrained);
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }

  async function apply(): Promise<RuntimeStatus> {
    status = {
      ...status,
      desiredRevision: status.desiredRevision + 1,
      pending: true,
      lastError: null,
    };
    let failure: RuntimeApplyError = 'load_failed';
    try {
      // The database retains desired state even if loading or applying fails.
      // Each explicit request reloads it, including any newer persisted edits.
      const desired = await deps.loadConfig();
      failure = 'prepare_failed';
      const descriptions = describe(desired);
      const changed = new Set(retired);
      for (const [id, fingerprint] of appliedDescriptions) {
        if (descriptions.get(id) !== fingerprint) changed.add(id);
      }
      const replacements: TaskDefinition[] = desired.taskDefinitions.filter(
        (task) =>
          changed.has(task.key.taskId) ||
          descriptions.get(task.key.taskId) !==
            appliedDescriptions.get(task.key.taskId),
      );

      const previousEntries = new Map(
        applied.registry.map((entry) => [entry.row.id, entry]),
      );
      const registry = desired.registry.map((entry) => {
        const previous = previousEntries.get(entry.row.id);
        return previous &&
          integrationIdentity(previous) === integrationIdentity(entry)
          ? { ...entry, integration: previous.integration }
          : entry;
      });

      const tasksChanged = changed.size > 0 || replacements.length > 0;
      const snapshotChanged =
        registry.length !== applied.registry.length ||
        registry.some(
          (entry, index) =>
            entry.integration !== applied.registry[index]?.integration,
        );
      if (tasksChanged || snapshotChanged) {
        const prepared = tasksChanged
          ? deps.scheduler.prepare(replacements)
          : undefined;
        // Close request admission only when the published integration snapshot
        // changes; policy-only task updates do not affect API handlers.
        if (snapshotChanged) admissionClosed = true;
        // Remember retired handles even after a failed replacement or a
        // subsequent desired-state reversion: they cannot simply be resumed.
        for (const id of changed) retired.add(id);
        const displaced = [...retired];
        failure = 'apply_failed';
        deps.scheduler.quiesce(displaced);
        const [tasksDrained, requestsDrained] = await Promise.all([
          deps.scheduler.drain(displaced, deps.drainMs),
          snapshotChanged ? drainRequests() : Promise.resolve(true),
        ]);
        if (!tasksDrained || !requestsDrained) {
          status = { ...status, lastError: 'drain_timeout' };
          return { ...status };
        }
        if (prepared) deps.scheduler.replace(prepared, displaced);
      }

      applied = { ...desired, registry };
      appliedDescriptions = descriptions;
      retired.clear();
      status = {
        ...status,
        appliedRevision: status.desiredRevision,
        pending: false,
        lastError: null,
      };
    } catch {
      // Keep the last published registry/revision. Raw exceptions can contain
      // credentials and must not become request-visible apply status.
      status = { ...status, lastError: failure };
    } finally {
      // Failed application leaves the old snapshot published and admissible.
      admissionClosed = false;
    }
    return { ...status };
  }

  return {
    get status() {
      return { ...status };
    },
    get integrations() {
      return applied.registry.map((entry) => entry.integration);
    },
    acquireRequest() {
      if (admissionClosed || stopping) return undefined;
      const token = Symbol();
      requests.add(token);
      return {
        integrations: applied.registry.map((entry) => entry.integration),
        release() {
          if (!requests.delete(token)) return;
          if (requests.size === 0) {
            for (const onDrained of requestDrainWaiters) onDrained();
          }
        },
      };
    },
    reconcile() {
      if (stopping) {
        return Promise.reject(new RuntimeManagerStoppingError());
      }
      const result = tail.then(apply);
      tail = result.catch(() => {});
      return result;
    },
    stop() {
      stopping ??= tail.then(() => deps.scheduler.stop());
      return stopping;
    },
  };
}
