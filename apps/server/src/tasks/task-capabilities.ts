import type { IntegrationKind } from '@dashboard/contracts';
import type { TaskType } from '@dashboard/db';
import {
  getIntegrationFactory,
  type IntegrationCapability,
} from '@dashboard/integrations';

const capabilityByTaskType = {
  calendar: 'calendar',
  'media-releases': 'mediaReleases',
  docker: 'docker',
} as const satisfies Record<TaskType, IntegrationCapability>;

/** A kind without a registered factory supports no task type. */
export function supportsTaskType(
  kind: IntegrationKind,
  taskType: TaskType,
): boolean {
  return (
    getIntegrationFactory(kind)?.metadata.capabilities.includes(
      capabilityByTaskType[taskType],
    ) ?? false
  );
}
