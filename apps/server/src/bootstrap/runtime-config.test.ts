import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import {
  createConnection,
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

    const runtimeConfig = await loadRuntimeConfig(db, (rows) =>
      rows.map((row) => ({ row, integration })),
    );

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

test('a commit between both reads never mixes two generations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-config-'));
  const path = join(dir, 'test.sqlite');
  const db = createConnection(path);
  const writer = createConnection(path);
  try {
    // WAL lets the second connection commit while the loader is reading.
    db.$client.pragma('journal_mode = WAL');
    await runMigrations(db, migrationsFolder);
    const id = 'mixed-generations';
    await upsertIntegration(db, {
      id,
      kind: 'sonarr',
      name: 'Before',
      url: 'http://sonarr.test',
    });
    const policy = {
      id: 'policy',
      integrationId: id,
      runOnStart: false,
      expectedDurationMs: 1,
      failureMaxAttempts: 1,
      failureCooldownMs: 1,
    };
    await upsertTaskPolicy(db, {
      ...policy,
      taskType: 'calendar',
      everyMs: 1000,
    });

    const commitNextGeneration = vi.fn(() =>
      writer.$client.transaction(() => {
        writer.$client
          .prepare(
            "UPDATE integration_instances SET kind = 'docker', name = 'After'",
          )
          .run();
        writer.$client
          .prepare(
            "UPDATE task_policies SET task_type = 'docker', every_ms = 2000",
          )
          .run();
      })(),
    );
    // Barrier: commit once integrations were read, right before policies are.
    const prepare = db.$client.prepare.bind(db.$client);
    vi.spyOn(db.$client, 'prepare').mockImplementation((sql: string) => {
      if (
        sql.includes('task_policies') &&
        commitNextGeneration.mock.calls.length === 0
      ) {
        commitNextGeneration();
      }
      return prepare(sql);
    });

    const load = async () => {
      const seen: { kind: string; name: string; inTransaction: boolean }[] = [];
      const config = await loadRuntimeConfig(db, (rows) =>
        rows.map((row) => {
          seen.push({
            kind: row.kind,
            name: row.name,
            inTransaction: db.$client.inTransaction,
          });
          return {
            row,
            integration: {
              publicIntegration: { id: row.id },
              getCalendarEventsAsync: async () => [],
              getDashboardStatsAsync: async () => ({}) as never,
              startContainerAsync: async () => {},
              stopContainerAsync: async () => {},
              restartContainerAsync: async () => {},
              removeContainerAsync: async () => {},
            } as unknown as RegistryEntry['integration'],
          };
        }),
      );
      const policies = config.policiesByIntegration.get(id) ?? {};
      return { seen, policies: Object.keys(policies) };
    };

    expect(await load()).toEqual({
      seen: [{ kind: 'sonarr', name: 'Before', inTransaction: false }],
      policies: ['calendar'],
    });
    expect(commitNextGeneration).toHaveBeenCalledTimes(1);
    expect(await load()).toEqual({
      seen: [{ kind: 'docker', name: 'After', inTransaction: false }],
      policies: ['docker'],
    });
  } finally {
    vi.restoreAllMocks();
    db.$client.close();
    writer.$client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
