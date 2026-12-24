import { expect, test } from 'vitest';
import { createConnection, getAllIntegrations, runMigrations } from './index';

test('runMigrations applies the package migrations when no folder is given', async () => {
  const db = createConnection(':memory:');
  try {
    await runMigrations(db);
    expect(await getAllIntegrations(db)).toEqual([]);
  } finally {
    db.$client.close();
  }
});
