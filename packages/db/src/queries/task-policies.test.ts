import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createConnection, runMigrations } from '@dashboard/db';
import {
  getAllPoliciesByIntegrationId,
  getPolicyByIntegrationAndType,
  upsertTaskPolicy,
  deleteTaskPolicy,
} from './task-policies.js';
import { upsertIntegration } from './integrations.js';

const migrationsFolder = fileURLToPath(
  new URL('../../migrations', import.meta.url),
);

async function withTempDb<T>(
  fn: (db: ReturnType<typeof createConnection>) => Promise<T>,
): Promise<T> {
  const db = createConnection(':memory:');
  try {
    await runMigrations(db, migrationsFolder);
    return await fn(db);
  } finally {
    db.$client.close();
  }
}

test('getAllPoliciesByIntegrationId returns empty array when no policies', async () => {
  await withTempDb(async (db) => {
    const policies = await getAllPoliciesByIntegrationId(db, 'integration-1');
    expect(policies.length).toBe(0);
  });
});

test('getAllPoliciesByIntegrationId returns policies for integration', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();

    // Create integration instance first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId,
      taskType: 'media-releases',
      everyMs: 3600000,
      runOnStart: false,
      expectedDurationMs: 5000,
      failureMaxAttempts: 2,
      failureCooldownMs: 30000,
    });

    const policies = await getAllPoliciesByIntegrationId(db, integrationId);
    expect(policies.length).toBe(2);
  });
});

test('getPolicyByIntegrationAndType returns null when not found', async () => {
  await withTempDb(async (db) => {
    const result = await getPolicyByIntegrationAndType(
      db,
      'integration-1',
      'calendar',
    );
    expect(result).toBe(null);
  });
});

test('getPolicyByIntegrationAndType returns policy when exists', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();
    const id = randomUUID();

    // Create integration instance first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id,
      integrationId,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    const result = await getPolicyByIntegrationAndType(
      db,
      integrationId,
      'calendar',
    );
    expect(result, 'Debe encontrar la política').toBeTruthy();
    expect(result!.id).toBe(id);
    expect(result!.taskType).toBe('calendar');
    expect(result!.everyMs).toBe(14400000);
    expect(result!.runOnStart).toBe(true);
  });
});

test('upsertTaskPolicy creates new policy', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();
    const id = randomUUID();

    // Create integration instance first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id,
      integrationId,
      taskType: 'media-releases',
      everyMs: 3600000,
      runOnStart: false,
      expectedDurationMs: 5000,
      failureMaxAttempts: 2,
      failureCooldownMs: 30000,
    });

    const result = await getPolicyByIntegrationAndType(
      db,
      integrationId,
      'media-releases',
    );
    expect(result, 'Debe existir después de insertar').toBeTruthy();
    expect(result!.expectedDurationMs).toBe(5000);
  });
});

test('upsertTaskPolicy updates existing policy', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();
    const id = randomUUID();

    // Create integration instance first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id,
      integrationId,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    await upsertTaskPolicy(db, {
      id,
      integrationId,
      taskType: 'calendar',
      everyMs: 7200000,
      runOnStart: false,
      expectedDurationMs: 4000,
      failureMaxAttempts: 5,
      failureCooldownMs: 120000,
    });

    const result = await getPolicyByIntegrationAndType(
      db,
      integrationId,
      'calendar',
    );
    expect(result, 'Debe existir después de actualizar').toBeTruthy();
    expect(result!.everyMs).toBe(7200000);
    expect(result!.runOnStart).toBe(false);
    expect(result!.failureMaxAttempts).toBe(5);
  });
});

test('upsertTaskPolicy updates the existing row when input ID differs', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();
    const existingId = randomUUID();

    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id: existingId,
      integrationId,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId,
      taskType: 'calendar',
      everyMs: 7200000,
      runOnStart: false,
      expectedDurationMs: 4000,
      failureMaxAttempts: 5,
      failureCooldownMs: 120000,
    });

    const policies = await getAllPoliciesByIntegrationId(db, integrationId);
    expect(policies).toHaveLength(1);
    expect(policies[0]!.id).toBe(existingId);
    expect(policies[0]!.everyMs).toBe(7200000);
    expect(policies[0]!.runOnStart).toBe(false);
    expect(policies[0]!.expectedDurationMs).toBe(4000);
    expect(policies[0]!.failureMaxAttempts).toBe(5);
    expect(policies[0]!.failureCooldownMs).toBe(120000);
  });
});

test('upsertTaskPolicy maintains unique constraint', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();

    // Create integration instance first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    // Insertar otra política para el mismo integrationId pero diferente taskType
    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId,
      taskType: 'media-releases',
      everyMs: 3600000,
      runOnStart: false,
      expectedDurationMs: 5000,
      failureMaxAttempts: 2,
      failureCooldownMs: 30000,
    });

    const policies = await getAllPoliciesByIntegrationId(db, integrationId);
    expect(policies.length).toBe(2);
  });
});

test('deleteTaskPolicy removes policy', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();
    const id = randomUUID();

    // Create integration instance first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId,
      kind: 'sonarr',
      name: 'TestSonarr',
      url: 'http://localhost:8989',
    });

    await upsertTaskPolicy(db, {
      id,
      integrationId,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    await deleteTaskPolicy(db, integrationId, 'calendar');

    const result = await getPolicyByIntegrationAndType(
      db,
      integrationId,
      'calendar',
    );
    expect(result).toBe(null);
  });
});

test('deleteTaskPolicy is idempotent', async () => {
  await withTempDb(async (db) => {
    const integrationId = randomUUID();
    await deleteTaskPolicy(db, integrationId, 'calendar');
    await deleteTaskPolicy(db, integrationId, 'calendar');
    // No debe lanzar error
  });
});

test('policies map to correct integration IDs', async () => {
  await withTempDb(async (db) => {
    const integrationId1 = randomUUID();
    const integrationId2 = randomUUID();

    // Create integration instances first (FK requirement)
    await upsertIntegration(db, {
      id: integrationId1,
      kind: 'sonarr',
      name: 'TestSonarr1',
      url: 'http://localhost:8989',
    });

    await upsertIntegration(db, {
      id: integrationId2,
      kind: 'radarr',
      name: 'TestRadarr',
      url: 'http://localhost:7878',
    });

    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId: integrationId1,
      taskType: 'calendar',
      everyMs: 14400000,
      runOnStart: true,
      expectedDurationMs: 3000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    });

    await upsertTaskPolicy(db, {
      id: randomUUID(),
      integrationId: integrationId2,
      taskType: 'calendar',
      everyMs: 7200000,
      runOnStart: false,
      expectedDurationMs: 2000,
      failureMaxAttempts: 2,
      failureCooldownMs: 30000,
    });

    const policies1 = await getAllPoliciesByIntegrationId(db, integrationId1);
    const policies2 = await getAllPoliciesByIntegrationId(db, integrationId2);

    expect(policies1.length).toBe(1);
    expect(policies2.length).toBe(1);
    expect(policies1[0]!.everyMs).toBe(14400000);
    expect(policies2[0]!.everyMs).toBe(7200000);
  });
});
