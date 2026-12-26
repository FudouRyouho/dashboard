import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { connect, getAllIntegrations } from './index';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dashboard-db-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('connect creates the parent directory and opens an existing database again', async () => {
  const path = join(dir, 'nested', 'dashboard.sqlite');
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = await connect(path);
    try {
      expect(await getAllIntegrations(db)).toEqual([]);
    } finally {
      db.$client.close();
    }
  }
});

// Windows has no owner, group and others permission bits.
test.skipIf(process.platform === 'win32')(
  'connect leaves new and existing files readable only by their owner',
  async () => {
    const path = join(dir, 'dashboard.sqlite');
    for (let attempt = 0; attempt < 2; attempt++) {
      const db = await connect(path);
      db.$client.close();
      expect(statSync(path).mode & 0o777).toBe(0o600);
      chmodSync(path, 0o644);
    }
  },
);
