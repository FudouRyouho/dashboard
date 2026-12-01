import { getAllPoliciesByIntegrationId, type DB } from '@dashboard/db';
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

export async function loadRuntimeConfig(
  db: DB,
  registry: RegistryEntry[],
): Promise<RuntimeConfig> {
  const policiesByIntegration = new Map<string, IntegrationTaskPolicies>();

  for (const entry of registry) {
    const policyRows = await getAllPoliciesByIntegrationId(db, entry.row.id);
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
