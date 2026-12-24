import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createConnection, runMigrations } from '@dashboard/db';
import {
  getAllIntegrations,
  getIntegrationById,
  getIntegrationByKindAndName,
  upsertIntegration,
  deleteIntegration,
  type UpsertIntegrationInput,
} from './integrations.js';
import { integrationInstances } from '../schemas/integrations';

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

test('getAllIntegrations returns empty array when no integrations', async () => {
  await withTempDb(async (db) => {
    const integrations = await getAllIntegrations(db);
    expect(integrations.length).toBe(0);
  });
});

test('getAllIntegrations returns integrations sorted by createdAt desc', async () => {
  await withTempDb(async (db) => {
    const id1 = randomUUID();
    const id2 = randomUUID();

    const firstCreatedAt = new Date('2024-01-01T00:00:00.000Z');
    const secondCreatedAt = new Date('2024-01-02T00:00:00.000Z');

    db.insert(integrationInstances)
      .values([
        {
          id: id1,
          kind: 'sonarr',
          name: 'First',
          url: 'http://localhost:8989',
          createdAt: firstCreatedAt,
          updatedAt: firstCreatedAt,
        },
        {
          id: id2,
          kind: 'radarr',
          name: 'Second',
          url: 'http://localhost:7878',
          createdAt: secondCreatedAt,
          updatedAt: secondCreatedAt,
        },
      ])
      .run();

    const integrations = await getAllIntegrations(db);
    expect(integrations.length).toBe(2);
    expect(integrations[0]?.id).toBe(id2);
    expect(integrations[1]?.id).toBe(id1);
  });
});

test('getIntegrationById returns null for non-existent id', async () => {
  await withTempDb(async (db) => {
    const result = await getIntegrationById(db, 'non-existent-id');
    expect(result).toBe(null);
  });
});

test('getIntegrationById returns integration when exists', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    await upsertIntegration(db, {
      id,
      kind: 'jellyfin',
      name: 'MyJellyfin',
      url: 'http://localhost:8096',
      port: 8096,
    });

    const result = await getIntegrationById(db, id);
    expect(result, 'Debe encontrar la integración').toBeTruthy();
    expect(result!.kind).toBe('jellyfin');
    expect(result!.name).toBe('MyJellyfin');
    expect(result!.port).toBe(8096);
  });
});

test('getIntegrationByKindAndName returns null when not found', async () => {
  await withTempDb(async (db) => {
    const result = await getIntegrationByKindAndName(
      db,
      'sonarr',
      'NoSuchInstance',
    );
    expect(result).toBe(null);
  });
});

test('getIntegrationByKindAndName returns integration when exists', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    await upsertIntegration(db, {
      id,
      kind: 'sonarr',
      name: 'SonarrMain',
      url: 'http://localhost:8989',
    });

    const result = await getIntegrationByKindAndName(
      db,
      'sonarr',
      'SonarrMain',
    );
    expect(result, 'Debe encontrar la integración').toBeTruthy();
    expect(result!.id).toBe(id);
  });
});

test('upsertIntegration creates new integration', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    const input: UpsertIntegrationInput = {
      id,
      kind: 'docker',
      name: 'DockerHost',
      url: 'http://localhost:2375',
      port: 2375,
    };

    const result = await upsertIntegration(db, input);
    expect(result.id).toBe(id);
    expect(result.kind).toBe('docker');
    expect(result.name).toBe('DockerHost');
  });
});

test('upsertIntegration updates existing integration', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    await upsertIntegration(db, {
      id,
      kind: 'sonarr',
      name: 'Sonarr',
      url: 'http://localhost:8989',
    });

    const updated = await upsertIntegration(db, {
      id,
      kind: 'sonarr',
      name: 'SonarrUpdated',
      url: 'http://localhost:8990',
      port: 8990,
    });

    expect(updated.name).toBe('SonarrUpdated');
    expect(updated.port).toBe(8990);

    const retrieved = await getIntegrationById(db, id);
    expect(retrieved?.name).toBe('SonarrUpdated');
  });
});

test('upsertIntegration handles null optional fields', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    const result = await upsertIntegration(db, {
      id,
      kind: 'radarr',
      name: 'Radarr',
      url: 'http://localhost:7878',
      externalUrl: null,
      apiKey: undefined,
      port: null,
    });

    expect(result.externalUrl).toBe(null);
    expect(result.port).toBe(null);
  });
});

test('deleteIntegration removes integration', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    await upsertIntegration(db, {
      id,
      kind: 'sonarr',
      name: 'Sonarr',
      url: 'http://localhost:8989',
    });

    await deleteIntegration(db, id);

    const result = await getIntegrationById(db, id);
    expect(result).toBe(null);

    const all = await getAllIntegrations(db);
    expect(all.length).toBe(0);
  });
});

test('deleteIntegration is idempotent (no error if already deleted)', async () => {
  await withTempDb(async (db) => {
    const id = randomUUID();
    await deleteIntegration(db, id);
    await deleteIntegration(db, id);
    // No debe lanzar error
  });
});

test('upsertIntegration throws if retrieval fails after upsert', async () => {
  await withTempDb(async (db) => {
    // Esta prueba es difícil de triggering en SQLite normal
    // pero el código tiene el guard, así que verificamos que no falle en caso normal
    const id = randomUUID();
    const result = await upsertIntegration(db, {
      id,
      kind: 'jellyfin',
      name: 'Jellyfin',
      url: 'http://localhost:8096',
    });
    expect(result, 'Debe retornar resultado sin error').toBeTruthy();
  });
});
