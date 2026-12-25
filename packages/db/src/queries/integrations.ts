import type { DB } from '../connection';
import { integrationInstances } from '../schemas/integrations';
import { taskPolicies } from '../schemas/tasks';
import type { TaskType } from './task-policies';
import { eq, desc, and } from 'drizzle-orm';
import { type IntegrationKind } from '@dashboard/contracts';

export interface IntegrationInstanceRow {
  id: string;
  kind: IntegrationKind;
  name: string;
  url: string;
  externalUrl: string | null;
  apiKey?: string | null;
  username?: string | null;
  password?: string | null;
  port: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertIntegrationInput {
  id: string;
  kind: IntegrationKind;
  name: string;
  url: string;
  externalUrl?: string | null;
  apiKey?: string;
  username?: string | null;
  password?: string | null;
  port?: number | null;
}

export function toIntegrationRow(
  row: typeof integrationInstances.$inferSelect,
): IntegrationInstanceRow {
  return { ...row, kind: row.kind as IntegrationKind };
}

/**
 * Get all integration instances, sorted by creation date descending
 * @param db Database connection
 * @returns List of integration instances
 */
export async function getAllIntegrations(
  db: DB,
): Promise<IntegrationInstanceRow[]> {
  const rows = await db
    .select()
    .from(integrationInstances)
    .orderBy(desc(integrationInstances.createdAt));
  return rows.map(toIntegrationRow);
}

/**
 * Get a single integration instance by ID
 * @param db Database connection
 * @param id Integration ID
 * @returns Integration instance or null
 */
export async function getIntegrationById(
  db: DB,
  id: string,
): Promise<IntegrationInstanceRow | null> {
  const results = await db
    .select()
    .from(integrationInstances)
    .where(eq(integrationInstances.id, id))
    .limit(1);
  const r = results[0];
  return r ? { ...r, kind: r.kind as IntegrationKind } : null;
}

/**
 * Get an integration instance by kind and name
 * @param db Database connection
 * @param kind Integration type (sonarr/radarr/jellyfin/docker)
 * @param name Integration name
 * @returns Integration instance or null
 */
export async function getIntegrationByKindAndName(
  db: DB,
  kind: string,
  name: string,
): Promise<IntegrationInstanceRow | null> {
  const results = await db
    .select()
    .from(integrationInstances)
    .where(
      and(
        eq(integrationInstances.kind, kind),
        eq(integrationInstances.name, name),
      ),
    )
    .limit(1);
  const r = results[0];
  return r ? { ...r, kind: r.kind as IntegrationKind } : null;
}

/**
 * Insert or update an integration instance in one write transaction.
 * @param assertKindChange Runs before the write, only when an existing instance
 * changes its kind; throwing leaves the database untouched.
 * @returns Stored integration instance
 */
// eslint-disable-next-line @typescript-eslint/require-await -- async turns a throw into a rejection
export async function upsertIntegration(
  db: DB,
  input: UpsertIntegrationInput,
  assertKindChange?: (policyTaskTypes: TaskType[]) => void,
): Promise<IntegrationInstanceRow> {
  const now = new Date();
  const values = {
    kind: input.kind,
    name: input.name,
    url: input.url,
    externalUrl: input.externalUrl ?? null,
    apiKey: input.apiKey,
    username: input.username ?? null,
    password: input.password ?? null,
    port: input.port ?? null,
    updatedAt: now,
  };

  // Immediate: take the write lock before reading what the write depends on.
  return db.transaction(
    (tx) => {
      const byId = eq(integrationInstances.id, input.id);
      const existing = tx.select().from(integrationInstances).where(byId).get();

      if (existing) {
        if (assertKindChange && existing.kind !== input.kind) {
          const policies = tx
            .select({ taskType: taskPolicies.taskType })
            .from(taskPolicies)
            .where(eq(taskPolicies.integrationId, input.id))
            .all();
          assertKindChange(policies.map((policy) => policy.taskType));
        }
        tx.update(integrationInstances).set(values).where(byId).run();
      } else {
        tx.insert(integrationInstances)
          .values({ id: input.id, ...values, createdAt: now })
          .run();
      }

      const stored = tx.select().from(integrationInstances).where(byId).get();
      if (!stored)
        throw new Error(`Failed to retrieve integration: ${input.id}`);
      return toIntegrationRow(stored);
    },
    { behavior: 'immediate' },
  );
}

/**
 * Delete an integration instance
 * @param db Database connection
 * @param id Integration ID
 */
export async function deleteIntegration(db: DB, id: string): Promise<void> {
  await db.delete(integrationInstances).where(eq(integrationInstances.id, id));
}
