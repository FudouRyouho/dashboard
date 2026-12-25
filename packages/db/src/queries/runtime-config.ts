import { desc } from 'drizzle-orm';
import type { DB } from '../connection';
import { integrationInstances } from '../schemas/integrations';
import { taskPolicies } from '../schemas/tasks';
import { toIntegrationRow, type IntegrationInstanceRow } from './integrations';
import { toTaskPolicyRow, type TaskPolicyRow } from './task-policies';

export interface RuntimeConfigRows {
  /** Newest first, like `getAllIntegrations`. */
  integrations: IntegrationInstanceRow[];
  policies: TaskPolicyRow[];
}

/**
 * Both lists come from one read transaction, so a concurrent commit is seen
 * entirely or not at all. The transaction is closed when this returns.
 */
export function getRuntimeConfigRows(db: DB): RuntimeConfigRows {
  return db.transaction((tx) => ({
    integrations: tx
      .select()
      .from(integrationInstances)
      .orderBy(desc(integrationInstances.createdAt))
      .all()
      .map(toIntegrationRow),
    policies: tx.select().from(taskPolicies).all().map(toTaskPolicyRow),
  }));
}
