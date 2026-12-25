import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  createConnection,
  getAllIntegrations,
  getAllPoliciesByIntegrationId,
  getRuntimeConfigRows,
  runMigrations,
  upsertIntegration,
  upsertTaskPolicy,
} from '@dashboard/db';

const migrationsFolder = fileURLToPath(
  new URL('../../migrations', import.meta.url),
);

test('getRuntimeConfigRows returns the same rows as the single queries', async () => {
  const db = createConnection(':memory:');
  try {
    await runMigrations(db, migrationsFolder);
    expect(getRuntimeConfigRows(db)).toEqual({
      integrations: [],
      policies: [],
    });

    for (const id of ['first', 'second']) {
      await upsertIntegration(db, {
        id,
        kind: 'sonarr',
        name: id,
        url: 'http://sonarr.test',
      });
    }
    await upsertTaskPolicy(db, {
      id: 'policy',
      integrationId: 'second',
      taskType: 'calendar',
      everyMs: 1000,
      runOnStart: true,
      expectedDurationMs: 10,
      failureMaxAttempts: 2,
      failureCooldownMs: 20,
    });

    const rows = getRuntimeConfigRows(db);
    expect(rows.integrations).toEqual(await getAllIntegrations(db));
    expect(rows.policies).toEqual(
      await getAllPoliciesByIntegrationId(db, 'second'),
    );
    expect(rows.policies[0]?.runOnStart).toBe(true);
    expect(db.$client.inTransaction).toBe(false);
  } finally {
    db.$client.close();
  }
});
