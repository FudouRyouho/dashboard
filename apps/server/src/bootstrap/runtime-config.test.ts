import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  createConnection,
  getAllIntegrations,
  runMigrations,
  upsertIntegration,
  upsertTaskPolicy,
} from '@dashboard/db';
import type { RegistryEntry } from './integrations';
import { loadRuntimeConfig } from './runtime-config';

const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);

test('loads and applies calendar, media-release, and Docker policies', async () => {
  const db = createConnection(':memory:');
  try {
    await runMigrations(db, migrationsFolder);
    const integrationId = 'runtime-config-test';
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'Runtime config test',
      url: 'http://localhost:8989',
    });

    const policyValues = [
      {
        taskType: 'calendar',
        everyMs: 1000,
        runOnStart: false,
        expectedDurationMs: 101,
        failureMaxAttempts: 2,
        failureCooldownMs: 201,
      },
      {
        taskType: 'media-releases',
        everyMs: 2000,
        runOnStart: true,
        expectedDurationMs: 202,
        failureMaxAttempts: 3,
        failureCooldownMs: 302,
      },
      {
        taskType: 'docker',
        everyMs: 3000,
        runOnStart: false,
        expectedDurationMs: 303,
        failureMaxAttempts: 4,
        failureCooldownMs: 403,
      },
    ] as const;

    for (const policy of policyValues) {
      await upsertTaskPolicy(db, {
        id: `${integrationId}-${policy.taskType}`,
        integrationId,
        ...policy,
      });
    }

    const [row] = await getAllIntegrations(db);
    if (!row) throw new Error('Expected the seeded integration row');

    const integration = {
      publicIntegration: { id: integrationId },
      getCalendarEventsAsync: async () => [],
      getMediaReleasesAsync: async () => [],
      getDashboardStatsAsync: async () => ({}) as never,
      startContainerAsync: async () => {},
      stopContainerAsync: async () => {},
      restartContainerAsync: async () => {},
      removeContainerAsync: async () => {},
    } as unknown as RegistryEntry['integration'];

    const runtimeConfig = await loadRuntimeConfig(db, [{ row, integration }]);

    expect(runtimeConfig.policiesByIntegration.get(integrationId)).toEqual({
      calendar: {
        everyMs: 1000,
        runOnStart: false,
        expectedDurationMs: 101,
        failurePolicy: { maxAttempts: 2, cooldownMs: 201 },
      },
      'media-releases': {
        everyMs: 2000,
        runOnStart: true,
        expectedDurationMs: 202,
        failurePolicy: { maxAttempts: 3, cooldownMs: 302 },
      },
      docker: {
        everyMs: 3000,
        runOnStart: false,
        expectedDurationMs: 303,
        failurePolicy: { maxAttempts: 4, cooldownMs: 403 },
      },
    });
    expect(runtimeConfig.taskDefinitions.map((task) => task.everyMs)).toEqual([
      1000, 2000, 3000,
    ]);
    expect(
      runtimeConfig.taskDefinitions.map((task) => task.failurePolicy),
    ).toEqual([
      { maxAttempts: 2, cooldownMs: 201 },
      { maxAttempts: 3, cooldownMs: 302 },
      { maxAttempts: 4, cooldownMs: 403 },
    ]);
  } finally {
    db.$client.close();
  }
});
