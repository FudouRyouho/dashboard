import type { DB } from '../connection';
import { integrationInstances } from '../schemas/integrations';
import { taskPolicies } from '../schemas/tasks';
import { toIntegrationRow, type IntegrationInstanceRow } from './integrations';
import { eq, and } from 'drizzle-orm';

export type TaskType = 'calendar' | 'docker' | 'media-releases';

export interface TaskPolicyRow {
  id: string;
  integrationId: string;
  taskType: TaskType;
  everyMs: number;
  runOnStart: boolean;
  expectedDurationMs: number;
  failureMaxAttempts: number;
  failureCooldownMs: number;
}

export interface UpsertTaskPolicyInput {
  id: string;
  integrationId: string;
  taskType: TaskType;
  everyMs: number;
  runOnStart: boolean;
  expectedDurationMs: number;
  failureMaxAttempts: number;
  failureCooldownMs: number;
}

function parseRunOnStart(value: boolean | number): boolean {
  return value === 1 || value === true;
}

export function toTaskPolicyRow(
  row: typeof taskPolicies.$inferSelect,
): TaskPolicyRow {
  return { ...row, runOnStart: parseRunOnStart(row.runOnStart) };
}

function serializeRunOnStart(value: boolean): number {
  return value ? 1 : 0;
}

/**
 * Get all policies for a given integration
 * @param db Database connection
 * @param integrationId Integration ID
 * @returns Policy list
 */
export async function getAllPoliciesByIntegrationId(
  db: DB,
  integrationId: string,
): Promise<TaskPolicyRow[]> {
  const results = await db
    .select()
    .from(taskPolicies)
    .where(eq(taskPolicies.integrationId, integrationId));
  return results.map(toTaskPolicyRow);
}

/**
 * Get a policy for a specific integration and task type
 * @param db Database connection
 * @param integrationId Integration ID
 * @param taskType Task type (calendar/media-releases)
 * @returns Policy or null
 */
export async function getPolicyByIntegrationAndType(
  db: DB,
  integrationId: string,
  taskType: TaskType,
): Promise<TaskPolicyRow | null> {
  const results = await db
    .select()
    .from(taskPolicies)
    .where(
      and(
        eq(taskPolicies.integrationId, integrationId),
        eq(taskPolicies.taskType, taskType),
      ),
    )
    .limit(1);
  const row = results[0];
  return row ? toTaskPolicyRow(row) : null;
}

/**
 * Insert or update the policy of an integration and task type in one write
 * transaction.
 * @param assertIntegration Runs before the write with the stored integration,
 * or null when it does not exist; throwing leaves the database untouched.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- async turns a throw into a rejection
export async function upsertTaskPolicy(
  db: DB,
  input: UpsertTaskPolicyInput,
  assertIntegration?: (integration: IntegrationInstanceRow | null) => void,
): Promise<void> {
  const settings = {
    everyMs: input.everyMs,
    runOnStart: serializeRunOnStart(input.runOnStart),
    expectedDurationMs: input.expectedDurationMs,
    failureMaxAttempts: input.failureMaxAttempts,
    failureCooldownMs: input.failureCooldownMs,
  };

  // Immediate: take the write lock before reading what the write depends on.
  db.transaction(
    (tx) => {
      if (assertIntegration) {
        const integration = tx
          .select()
          .from(integrationInstances)
          .where(eq(integrationInstances.id, input.integrationId))
          .get();
        assertIntegration(integration ? toIntegrationRow(integration) : null);
      }

      const existing = tx
        .select({ id: taskPolicies.id })
        .from(taskPolicies)
        .where(
          and(
            eq(taskPolicies.integrationId, input.integrationId),
            eq(taskPolicies.taskType, input.taskType),
          ),
        )
        .get();

      if (existing) {
        tx.update(taskPolicies)
          .set(settings)
          .where(eq(taskPolicies.id, existing.id))
          .run();
      } else {
        tx.insert(taskPolicies)
          .values({
            id: input.id,
            integrationId: input.integrationId,
            taskType: input.taskType,
            ...settings,
          })
          .run();
      }
    },
    { behavior: 'immediate' },
  );
}

/**
 * Delete a policy for a specific integration and task type
 * @param db Database connection
 * @param integrationId Integration ID
 * @param taskType Task type (calendar/media-releases)
 */
export async function deleteTaskPolicy(
  db: DB,
  integrationId: string,
  taskType: TaskType,
): Promise<void> {
  await db
    .delete(taskPolicies)
    .where(
      and(
        eq(taskPolicies.integrationId, integrationId),
        eq(taskPolicies.taskType, taskType),
      ),
    );
}
