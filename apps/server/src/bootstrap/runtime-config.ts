import {
  getRuntimeConfigRows,
  type DB,
  type IntegrationInstanceRow,
} from '@dashboard/db';
import type { TaskDefinition, TaskPolicy } from '@dashboard/tasks';
import { createTaskDefinitions } from '../tasks/create-task-definitions';
import type { RegistryEntry } from './integrations';

export interface IntegrationTaskPolicies {
  calendar?: TaskPolicy;
  'media-releases'?: TaskPolicy;
  docker?: TaskPolicy;
}

export interface RuntimeConfig {
  registry: RegistryEntry[];
  policiesByIntegration: Map<string, IntegrationTaskPolicies>;
  taskDefinitions: TaskDefinition[];
}

/**
 * Integrations and policies come from the same database snapshot, whose
 * transaction is already closed when `buildRegistry` runs.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- async turns a throw into a rejection
export async function loadRuntimeConfig(
  db: DB,
  buildRegistry: (rows: IntegrationInstanceRow[]) => RegistryEntry[],
): Promise<RuntimeConfig> {
  const rows = getRuntimeConfigRows(db);
  const registry = buildRegistry(rows.integrations);
  const policiesByIntegration = new Map<string, IntegrationTaskPolicies>();

  for (const entry of registry) {
    const policyRows = rows.policies.filter(
      (policy) => policy.integrationId === entry.row.id,
    );
    const policies: IntegrationTaskPolicies = {};

    for (const row of policyRows) {
      policies[row.taskType] = {
        everyMs: row.everyMs,
        runOnStart: row.runOnStart,
        expectedDurationMs: row.expectedDurationMs,
        failurePolicy: {
          maxAttempts: row.failureMaxAttempts,
          cooldownMs: row.failureCooldownMs,
        },
      };
    }

    policiesByIntegration.set(entry.row.id, policies);
  }

  return {
    registry,
    policiesByIntegration,
    taskDefinitions: createTaskDefinitions(registry, policiesByIntegration),
  };
}
