/*
 * Pure TypeScript interfaces — zero runtime dependencies.
 * TestDb mirrors the Drizzle-like query builder surface used in tests.
 */
export interface TestDb {
  select: (...args: unknown[]) => unknown;
  insert: (...args: unknown[]) => unknown;
  update: (...args: unknown[]) => unknown;
  delete: (...args: unknown[]) => unknown;
  query: (...args: unknown[]) => unknown;
  execute: (...args: unknown[]) => unknown;
}

/*
 * Type for a factory that creates a real DB instance.
 * Consumer packages (e.g. @dashboard/db) export their own withTempDb
 * helper that accepts this factory type.
 */
export type CreateDbFn = () => TestDb;
