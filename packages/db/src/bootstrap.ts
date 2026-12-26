import { createConnection, runMigrations, type DB } from './index';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface DatabaseConfig {
  path: string;
  migrationsFolder?: string;
}

export async function initializeDatabase(config: DatabaseConfig): Promise<DB> {
  const migrationsFolder =
    config.migrationsFolder ?? join(__dirname, '../migrations');
  const db = createConnection(config.path);
  await runMigrations(db, migrationsFolder);
  return db;
}

/** Leaves the file readable only by its owner: it stores credentials unencrypted. */
export async function connect(dbPath: string): Promise<DB> {
  const dbDir = dirname(dbPath);
  if (!existsSync(dbDir)) {
    mkdirSync(dbDir, { recursive: true });
  }
  const db = await initializeDatabase({ path: dbPath });
  if (!db.$client.memory) chmodSync(dbPath, 0o600);
  return db;
}
