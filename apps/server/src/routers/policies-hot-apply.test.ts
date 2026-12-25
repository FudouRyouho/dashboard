import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createConnection,
  getPolicyByIntegrationAndType,
  runMigrations,
  type IntegrationInstanceRow,
  upsertIntegration,
  upsertTaskPolicy,
} from '@dashboard/db';
import type { Scheduler, TaskDefinition } from '@dashboard/tasks';
import { createTestTRPCContext } from '@dashboard/testing-utils';
import type { RegistryEntry } from '../bootstrap/integrations';
import { loadRuntimeConfig } from '../bootstrap/runtime-config';
import { createRuntimeManager } from '../runtime/runtime-manager';
import { integrationsRouter } from './integrations';
import { policiesRouter } from './policies';

type TaskType = 'calendar' | 'media-releases' | 'docker';
type FixtureIntegrationKind = 'sonarr' | 'jellyfin' | 'docker';
type PolicyInput = {
  id: string;
  integrationId: string;
  taskType: TaskType;
  everyMs: number;
  runOnStart: boolean;
  expectedDurationMs: number;
  failureMaxAttempts: number;
  failureCooldownMs: number;
};

const integrationId = 'policy-hot-apply';
const taskTypes: TaskType[] = ['calendar', 'media-releases', 'docker'];
const kindByTaskType: Record<TaskType, FixtureIntegrationKind> = {
  calendar: 'sonarr',
  'media-releases': 'jellyfin',
  docker: 'docker',
};
const defaultInterval: Record<TaskType, number> = {
  calendar: 14_400_000,
  'media-releases': 3_600_000,
  docker: 30_000,
};
const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
});

function createIntegration(
  id: string,
  kind: FixtureIntegrationKind,
): RegistryEntry['integration'] {
  const base = { publicIntegration: { id } };
  if (kind === 'sonarr') {
    return {
      ...base,
      getCalendarEventsAsync: async () => [],
    } as unknown as RegistryEntry['integration'];
  }
  if (kind === 'jellyfin') {
    return {
      ...base,
      getMediaReleasesAsync: async () => [],
    } as unknown as RegistryEntry['integration'];
  }
  return {
    ...base,
    getDashboardStatsAsync: async () => ({}) as never,
    startContainerAsync: async () => {},
    stopContainerAsync: async () => {},
    restartContainerAsync: async () => {},
    removeContainerAsync: async () => {},
  } as unknown as RegistryEntry['integration'];
}

function makePolicy(
  taskType: TaskType,
  id = `${integrationId}-${taskType}`,
  overrides: Partial<PolicyInput> = {},
): PolicyInput {
  return {
    id,
    integrationId,
    taskType,
    everyMs: 123_000,
    runOnStart: false,
    expectedDurationMs: 45_000,
    failureMaxAttempts: 2,
    failureCooldownMs: 90_000,
    ...overrides,
  };
}

function expectDefinition(definition: TaskDefinition, policy: PolicyInput) {
  expect(definition).toMatchObject({
    everyMs: policy.everyMs,
    runOnStart: policy.runOnStart,
    expectedDurationMs: policy.expectedDurationMs,
    failurePolicy: {
      maxAttempts: policy.failureMaxAttempts,
      cooldownMs: policy.failureCooldownMs,
    },
  });
}

async function createRuntimeHarness(kind: FixtureIntegrationKind = 'sonarr') {
  const db = createConnection(':memory:');
  await runMigrations(db, migrationsFolder);
  await upsertIntegration(db, {
    id: integrationId,
    kind,
    name: 'Policy hot-apply fixture',
    url: 'http://sonarr.test',
  });

  const registryEntries = (rows: IntegrationInstanceRow[]) =>
    rows.map((row) => ({
      row,
      integration: createIntegration(
        row.id,
        row.kind as FixtureIntegrationKind,
      ),
    }));
  const loadConfig = vi.fn(async () => loadRuntimeConfig(db, registryEntries));
  const initialConfig = await loadConfig();
  const scheduler = {
    prepare: vi.fn((definitions: TaskDefinition[]) => ({
      taskIds: definitions.map((definition) => definition.key.taskId),
    })),
    quiesce: vi.fn(),
    drain: vi.fn(async () => true),
    replace: vi.fn(),
    stop: vi.fn(async () => {}),
  } satisfies Scheduler;
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
    drainMs: 10,
  });
  loadConfig.mockClear();

  const ctx = createTestTRPCContext({ db });
  const policyCaller = policiesRouter.createCaller({
    ...ctx,
    runtimeManager: manager,
  });
  const runtimeCaller = integrationsRouter.createCaller({
    ...ctx,
    runtimeManager: manager,
  });
  cleanups.push(async () => {
    await manager.stop();
    db.$client.close();
  });

  return {
    db,
    manager,
    scheduler,
    loadConfig,
    initialConfig,
    registryEntries,
    policyCaller,
    runtimeCaller,
  };
}

describe('policy runtime hot-apply', () => {
  test.each(taskTypes)(
    '%s create, update, no-op and delete update only its task and preserve void outputs',
    async (taskType) => {
      const {
        db,
        manager,
        scheduler,
        loadConfig,
        initialConfig,
        policyCaller,
        runtimeCaller,
      } = await createRuntimeHarness(kindByTaskType[taskType]);
      const defaultTask = initialConfig.taskDefinitions.find(
        (definition) => definition.everyMs === defaultInterval[taskType],
      );
      if (!defaultTask) throw new Error(`Missing default ${taskType} task`);

      const created = makePolicy(taskType);
      await expect(policyCaller.upsert(created)).resolves.toBeUndefined();
      expect(
        await getPolicyByIntegrationAndType(db, integrationId, taskType),
      ).toMatchObject(created);
      expect(scheduler.prepare).toHaveBeenCalledTimes(1);
      const createDefinitions = scheduler.prepare.mock.calls[0]?.[0];
      expect(createDefinitions).toHaveLength(1);
      const createdDefinition = createDefinitions?.[0];
      if (!createdDefinition) throw new Error('Expected a prepared task');
      expect(createdDefinition.key.taskId).toBe(defaultTask.key.taskId);
      expectDefinition(createdDefinition, created);
      expect(manager.status.pending).toBe(false);
      expect(await runtimeCaller.runtimeStatus()).toMatchObject({
        pending: false,
      });

      scheduler.prepare.mockClear();
      scheduler.quiesce.mockClear();
      scheduler.drain.mockClear();
      scheduler.replace.mockClear();
      loadConfig.mockClear();
      await expect(policyCaller.upsert(created)).resolves.toBeUndefined();
      expect(loadConfig).toHaveBeenCalledTimes(1);
      expect(scheduler.prepare).not.toHaveBeenCalled();
      expect(scheduler.quiesce).not.toHaveBeenCalled();
      expect(scheduler.drain).not.toHaveBeenCalled();
      expect(scheduler.replace).not.toHaveBeenCalled();

      const updated = makePolicy(taskType, `${created.id}-incoming`, {
        everyMs: created.everyMs + 1_000,
        runOnStart: true,
        expectedDurationMs: created.expectedDurationMs + 1_000,
        failureMaxAttempts: created.failureMaxAttempts + 1,
        failureCooldownMs: created.failureCooldownMs + 1_000,
      });
      scheduler.prepare.mockClear();
      await expect(policyCaller.upsert(updated)).resolves.toBeUndefined();
      const persistedUpdate = await getPolicyByIntegrationAndType(
        db,
        integrationId,
        taskType,
      );
      expect(persistedUpdate?.id).toBe(created.id);
      expect(persistedUpdate).toMatchObject({ ...updated, id: created.id });
      expect(scheduler.prepare).toHaveBeenCalledTimes(1);
      const updateDefinitions = scheduler.prepare.mock.calls[0]?.[0];
      expect(updateDefinitions).toHaveLength(1);
      const updatedDefinition = updateDefinitions?.[0];
      if (!updatedDefinition) throw new Error('Expected an updated task');
      expect(updatedDefinition.key.taskId).toBe(defaultTask.key.taskId);
      expectDefinition(updatedDefinition, updated);

      scheduler.prepare.mockClear();
      await expect(
        policyCaller.delete({ integrationId, taskType }),
      ).resolves.toBeUndefined();
      expect(
        await getPolicyByIntegrationAndType(db, integrationId, taskType),
      ).toBeNull();
      expect(scheduler.prepare).toHaveBeenCalledTimes(1);
      const resetDefinitions = scheduler.prepare.mock.calls[0]?.[0];
      expect(resetDefinitions).toHaveLength(1);
      const resetDefinition = resetDefinitions?.[0];
      if (!resetDefinition) throw new Error('Expected a default task');
      expect(resetDefinition.key.taskId).toBe(defaultTask.key.taskId);
      expect(resetDefinition).toMatchObject({
        everyMs: defaultTask.everyMs,
        runOnStart: defaultTask.runOnStart,
        expectedDurationMs: defaultTask.expectedDurationMs,
        failurePolicy: defaultTask.failurePolicy,
      });
      expect(manager.status.pending).toBe(false);
    },
  );

  test('unsupported policy creation leaves DB and runtime status unchanged', async () => {
    const { db, manager, loadConfig, policyCaller } =
      await createRuntimeHarness('docker');
    const status = manager.status;

    await expect(
      policyCaller.upsert(makePolicy('calendar')),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: `Integration "${integrationId}" (docker) does not support task type "calendar"`,
    });
    expect(
      await getPolicyByIntegrationAndType(db, integrationId, 'calendar'),
    ).toBeNull();
    expect(manager.status).toEqual(status);
    expect(loadConfig).not.toHaveBeenCalled();
  });

  test('unsupported update uses persisted kind, preserves the row, and permits delete recovery', async () => {
    const { db, manager, loadConfig, policyCaller } =
      await createRuntimeHarness('sonarr');
    const existingPolicy = makePolicy('calendar');
    await policyCaller.upsert(existingPolicy);
    const appliedStatus = manager.status;

    await upsertIntegration(db, {
      id: integrationId,
      kind: 'docker',
      name: 'Changed integration kind',
      url: 'http://docker.test',
    });
    loadConfig.mockClear();
    const persistedBefore = await getPolicyByIntegrationAndType(
      db,
      integrationId,
      'calendar',
    );

    await expect(
      policyCaller.upsert({
        ...existingPolicy,
        everyMs: existingPolicy.everyMs + 1_000,
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: `Integration "${integrationId}" (docker) does not support task type "calendar"`,
    });
    expect(
      await getPolicyByIntegrationAndType(db, integrationId, 'calendar'),
    ).toEqual(persistedBefore);
    expect(manager.status).toEqual(appliedStatus);
    expect(loadConfig).not.toHaveBeenCalled();

    await expect(
      policyCaller.delete({ integrationId, taskType: 'calendar' }),
    ).resolves.toBeUndefined();
    expect(
      await getPolicyByIntegrationAndType(db, integrationId, 'calendar'),
    ).toBeNull();
    expect(manager.status.pending).toBe(false);
  });

  test.each(taskTypes)(
    '%s default-equivalent overrides and absent deletes preserve task handles',
    async (taskType) => {
      const { initialConfig, manager, scheduler, policyCaller } =
        await createRuntimeHarness(kindByTaskType[taskType]);
      const defaultTask = initialConfig.taskDefinitions.find(
        (definition) => definition.everyMs === defaultInterval[taskType],
      );
      if (!defaultTask) throw new Error(`Missing default ${taskType} task`);
      const policy = makePolicy(
        taskType,
        `${integrationId}-${taskType}-defaults`,
        {
          everyMs: defaultTask.everyMs,
          runOnStart: defaultTask.runOnStart,
          expectedDurationMs: defaultTask.expectedDurationMs,
          failureMaxAttempts: defaultTask.failurePolicy.maxAttempts,
          failureCooldownMs: defaultTask.failurePolicy.cooldownMs,
        },
      );

      await policyCaller.upsert(policy);
      await policyCaller.delete({ integrationId, taskType });
      await policyCaller.delete({ integrationId, taskType });

      expect(scheduler.prepare).not.toHaveBeenCalled();
      expect(scheduler.quiesce).not.toHaveBeenCalled();
      expect(scheduler.drain).not.toHaveBeenCalled();
      expect(scheduler.replace).not.toHaveBeenCalled();
      expect(manager.status.pending).toBe(false);
    },
  );

  test('policy drain leaves API admission open and waits before replacement', async () => {
    const { manager, scheduler, policyCaller } = await createRuntimeHarness();
    let finishDrain!: (drained: boolean) => void;
    let notifyDrainStarted!: () => void;
    const drainStarted = new Promise<void>((resolve) => {
      notifyDrainStarted = resolve;
    });
    scheduler.drain.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishDrain = resolve;
          notifyDrainStarted();
        }),
    );

    const existingRequest = manager.acquireRequest();
    expect(existingRequest).toBeDefined();
    const mutation = policyCaller.upsert(makePolicy('calendar'));
    try {
      await drainStarted;
      const concurrentRequest = manager.acquireRequest();
      try {
        expect(concurrentRequest).toBeDefined();
        expect(scheduler.replace).not.toHaveBeenCalled();
      } finally {
        concurrentRequest?.release();
      }
    } finally {
      finishDrain(true);
      existingRequest?.release();
      await mutation;
    }

    expect(scheduler.replace).toHaveBeenCalledTimes(1);
    expect(manager.status.pending).toBe(false);
  });

  test('pending policy writes remain queryable and explicit retry applies without closing API admission', async () => {
    const { db, manager, scheduler, loadConfig, policyCaller, runtimeCaller } =
      await createRuntimeHarness();
    const policy = makePolicy('calendar');
    scheduler.drain.mockResolvedValueOnce(false);

    await expect(policyCaller.upsert(policy)).resolves.toBeUndefined();
    expect(
      await getPolicyByIntegrationAndType(db, integrationId, 'calendar'),
    ).toMatchObject(policy);
    expect(manager.status).toMatchObject({
      pending: true,
      lastError: 'drain_timeout',
    });
    expect(await runtimeCaller.runtimeStatus()).toMatchObject({
      pending: true,
      lastError: 'drain_timeout',
    });
    expect(scheduler.replace).not.toHaveBeenCalled();
    expect(loadConfig).toHaveBeenCalledTimes(1);

    await runtimeCaller.runtimeStatus();
    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect((await runtimeCaller.retryRuntime()).pending).toBe(false);
    expect(manager.status.pending).toBe(false);
    expect(loadConfig).toHaveBeenCalledTimes(2);
    expect(scheduler.replace).toHaveBeenCalledTimes(1);
  });

  test.each(['upsert', 'delete'] as const)(
    '%s DB failure preserves policy data and skips reconciliation',
    async (operation) => {
      const { db, manager, loadConfig, policyCaller } =
        await createRuntimeHarness();
      const policy = makePolicy('calendar');
      await upsertTaskPolicy(db, policy);
      await manager.reconcile();
      loadConfig.mockClear();
      const before = await getPolicyByIntegrationAndType(
        db,
        integrationId,
        'calendar',
      );
      const beforeStatus = manager.status;
      const method = operation === 'upsert' ? 'update' : 'delete';
      db.$client.exec(
        `CREATE TRIGGER fail_write BEFORE ${method} ON task_policies
         BEGIN SELECT RAISE(ABORT, 'database write failed'); END`,
      );

      const mutation =
        operation === 'upsert'
          ? policyCaller.upsert({ ...policy, everyMs: policy.everyMs + 1_000 })
          : policyCaller.delete({ integrationId, taskType: 'calendar' });
      await expect(mutation).rejects.toThrow('database write failed');
      expect(
        await getPolicyByIntegrationAndType(db, integrationId, 'calendar'),
      ).toEqual(before);
      expect(manager.status).toEqual(beforeStatus);
      expect(loadConfig).not.toHaveBeenCalled();
    },
  );

  test('policy mutation releases its lease before reconciling pending integration changes', async () => {
    const { db, manager, loadConfig, policyCaller } =
      await createRuntimeHarness();
    await upsertIntegration(db, {
      id: 'second-integration',
      kind: 'sonarr',
      name: 'Second integration',
      url: 'http://second-sonarr.test',
    });
    loadConfig.mockClear();

    await expect(
      policyCaller.upsert(makePolicy('calendar')),
    ).resolves.toBeUndefined();

    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect(manager.status.pending).toBe(false);
    expect(
      manager.integrations.map(({ publicIntegration }) => publicIntegration.id),
    ).toContain('second-integration');
  });

  test('shutdown rejection preserves the saved policy for the next runtime load', async () => {
    const { db, manager, policyCaller, registryEntries } =
      await createRuntimeHarness('docker');
    const policy = makePolicy('docker');
    const reconcile = manager.reconcile.bind(manager);
    vi.spyOn(manager, 'reconcile').mockImplementationOnce(async () => {
      await manager.stop();
      return reconcile();
    });

    await expect(policyCaller.upsert(policy)).resolves.toBeUndefined();
    expect(
      await getPolicyByIntegrationAndType(db, integrationId, 'docker'),
    ).toMatchObject(policy);
    const restarted = await loadRuntimeConfig(db, registryEntries);
    expect(
      restarted.policiesByIntegration.get(integrationId)?.docker,
    ).toMatchObject({
      everyMs: policy.everyMs,
      runOnStart: policy.runOnStart,
      expectedDurationMs: policy.expectedDurationMs,
      failurePolicy: {
        maxAttempts: policy.failureMaxAttempts,
        cooldownMs: policy.failureCooldownMs,
      },
    });
  });

  test('unexpected reconcile rejection propagates without undoing the policy write', async () => {
    const { db, manager, policyCaller } =
      await createRuntimeHarness('jellyfin');
    vi.spyOn(manager, 'reconcile').mockRejectedValueOnce(
      new Error('unexpected policy reconcile failure'),
    );

    await expect(
      policyCaller.upsert(makePolicy('media-releases')),
    ).rejects.toThrow('unexpected policy reconcile failure');
    expect(
      await getPolicyByIntegrationAndType(db, integrationId, 'media-releases'),
    ).not.toBeNull();
  });
});
