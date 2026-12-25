import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import {
  createConnection,
  getAllPoliciesByIntegrationId,
  getIntegrationById,
  runMigrations,
  upsertIntegration,
  upsertTaskPolicy,
  type DB,
} from '@dashboard/db';

const migrationsFolder = fileURLToPath(
  new URL('../../migrations', import.meta.url),
);
const sonarr = {
  id: 'shared',
  kind: 'sonarr' as const,
  name: 'Shared',
  url: 'http://shared.test',
};
const calendarPolicy = {
  id: 'policy',
  integrationId: sonarr.id,
  taskType: 'calendar' as const,
  everyMs: 1000,
  runOnStart: false,
  expectedDurationMs: 1,
  failureMaxAttempts: 1,
  failureCooldownMs: 1,
};

const changeKind = (db: DB, duringCheck?: () => void) =>
  upsertIntegration(db, { ...sonarr, kind: 'docker' }, (taskTypes) => {
    duringCheck?.();
    if (taskTypes.includes('calendar')) throw new Error('incompatible');
  });
const addPolicy = (db: DB, duringCheck?: () => void) =>
  upsertTaskPolicy(db, calendarPolicy, (integration) => {
    duringCheck?.();
    if (integration?.kind !== 'sonarr') throw new Error('incompatible');
  });

test.each([
  { name: 'kind change', first: changeKind, second: addPolicy },
  { name: 'policy upsert', first: addPolicy, second: changeKind },
])(
  'another connection cannot write between the check and the write of a $name',
  async ({ first, second }) => {
    const dir = mkdtempSync(join(tmpdir(), 'policy-lock-'));
    const path = join(dir, 'test.sqlite');
    const db = createConnection(path);
    const other = createConnection(path);
    try {
      db.$client.pragma('journal_mode = WAL');
      // Both connections share this thread, so waiting could never succeed.
      other.$client.pragma('busy_timeout = 0');
      await runMigrations(db, migrationsFolder);
      await upsertIntegration(db, sonarr);

      let intruder: Promise<unknown> | undefined;
      await first(db, () => {
        intruder = second(other).then(
          () => 'written',
          (error: unknown) => error,
        );
      });

      expect(await intruder).toMatchObject({ code: 'SQLITE_BUSY' });
      await expect(second(other)).rejects.toThrow('incompatible');
      const kind = (await getIntegrationById(db, sonarr.id))?.kind;
      const policies = await getAllPoliciesByIntegrationId(db, sonarr.id);
      expect([kind, policies.length]).toEqual(
        first === addPolicy ? ['sonarr', 1] : ['docker', 0],
      );
    } finally {
      db.$client.close();
      other.$client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
