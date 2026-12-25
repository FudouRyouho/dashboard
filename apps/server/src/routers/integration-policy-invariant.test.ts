import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createConnection,
  getAllPoliciesByIntegrationId,
  getIntegrationById,
  runMigrations,
} from '@dashboard/db';
import type { Scheduler, TaskDefinition } from '@dashboard/tasks';
import { createTestTRPCContext } from '@dashboard/testing-utils';
import { createIntegrationRegistry } from '../bootstrap/integrations';
import { loadRuntimeConfig } from '../bootstrap/runtime-config';
import { createRuntimeManager } from '../runtime/runtime-manager';
import { appRouter } from '../index';

const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const id = 'invariant';
const sonarr = {
  id,
  kind: 'sonarr' as const,
  name: 'Sonarr',
  url: 'http://sonarr.test',
  apiKey: 'must-not-leak',
};
const radarr = { ...sonarr, kind: 'radarr' as const, name: 'Radarr' };
const docker = {
  id,
  kind: 'docker' as const,
  name: 'Docker',
  url: 'http://docker.test',
};
const calendarPolicy = {
  id: 'calendar-policy',
  integrationId: id,
  taskType: 'calendar' as const,
  everyMs: 123_000,
  runOnStart: false,
  expectedDurationMs: 45_000,
  failureMaxAttempts: 2,
  failureCooldownMs: 90_000,
};
const incompatibleChange = {
  code: 'CONFLICT',
  message: `Integration "${id}" cannot change to "docker": it has policies for unsupported task types: calendar`,
};

async function createHarness() {
  const db = createConnection(':memory:');
  await runMigrations(db, migrationsFolder);
  const transactionDuringApply: boolean[] = [];
  const scheduler = {
    prepare: vi.fn((definitions: TaskDefinition[]) => ({
      taskIds: definitions.map((task) => task.key.taskId),
    })),
    quiesce: vi.fn(),
    drain: vi.fn(async () => {
      transactionDuringApply.push(db.$client.inTransaction);
      return true;
    }),
    replace: vi.fn(),
    stop: vi.fn(async () => {}),
  } satisfies Scheduler;
  const loadConfig = vi.fn(() =>
    loadRuntimeConfig(db, createIntegrationRegistry),
  );
  const manager = createRuntimeManager({
    initialConfig: await loadConfig(),
    scheduler,
    loadConfig,
    drainMs: 10,
  });
  loadConfig.mockClear();
  const caller = appRouter.createCaller({
    ...createTestTRPCContext({ db }),
    runtimeManager: manager,
  });
  cleanups.push(async () => {
    await manager.stop();
    db.$client.close();
  });
  const stored = async () => ({
    integration: await getIntegrationById(db, id),
    policies: await getAllPoliciesByIntegrationId(db, id),
  });
  return {
    caller,
    loadConfig,
    manager,
    scheduler,
    stored,
    transactionDuringApply,
  };
}

describe('integration kind and task policy invariant', () => {
  test('an incompatible kind change is rejected without side effects', async () => {
    const { caller, loadConfig, manager, scheduler, stored } =
      await createHarness();
    await caller.integrations.upsert(sonarr);
    await caller.policies.upsert(calendarPolicy);
    const before = await stored();
    const status = manager.status;
    const [applied] = manager.integrations;
    loadConfig.mockClear();
    scheduler.prepare.mockClear();
    scheduler.quiesce.mockClear();

    const error = await caller.integrations
      .upsert(docker)
      .catch((reason: unknown) => reason);

    expect(error).toMatchObject(incompatibleChange);
    expect(String(error)).not.toMatch(/must-not-leak|sonarr\.test/);
    expect(await stored()).toEqual(before);
    expect(manager.status).toEqual(status);
    expect(manager.integrations).toEqual([applied]);
    expect(loadConfig).not.toHaveBeenCalled();
    expect(scheduler.prepare).not.toHaveBeenCalled();
    expect(scheduler.quiesce).not.toHaveBeenCalled();
  });

  test('deleting the policy first makes the same change possible', async () => {
    const { caller, manager, stored, transactionDuringApply } =
      await createHarness();
    await caller.integrations.upsert(sonarr);
    await caller.policies.upsert(calendarPolicy);
    await caller.policies.delete({ integrationId: id, taskType: 'calendar' });

    await expect(caller.integrations.upsert(docker)).resolves.toMatchObject({
      kind: 'docker',
    });
    expect((await stored()).policies).toEqual([]);
    expect(manager.status.pending).toBe(false);
    expect(transactionDuringApply.length).toBeGreaterThan(0);
    expect(transactionDuringApply).not.toContain(true);
  });

  test('compatible kind changes and same-kind edits keep the policies', async () => {
    const { caller, manager, stored } = await createHarness();
    await caller.integrations.upsert(sonarr);
    await caller.policies.upsert(calendarPolicy);

    await caller.integrations.upsert({ ...sonarr, name: 'Renamed' });
    await caller.integrations.upsert(radarr);

    expect(await stored()).toMatchObject({
      integration: { kind: 'radarr', name: 'Radarr' },
      policies: [calendarPolicy],
    });
    expect(manager.status.pending).toBe(false);
  });

  test.each(['policy first', 'integration first'] as const)(
    'concurrent upserts keep only one side of an incompatible pair (%s)',
    async (order) => {
      const { caller, manager, stored } = await createHarness();
      await caller.integrations.upsert(sonarr);

      const mutations = [
        () => caller.policies.upsert(calendarPolicy),
        () => caller.integrations.upsert(docker),
      ];
      if (order === 'integration first') mutations.reverse();
      const results = await Promise.allSettled(mutations.map((run) => run()));

      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const { integration, policies } = await stored();
      expect([
        integration?.kind,
        policies.map((policy) => policy.taskType),
      ]).toEqual(
        policies.length > 0 ? ['sonarr', ['calendar']] : ['docker', []],
      );
      expect(manager.status.pending).toBe(false);
    },
  );
});
