import { Badge, Group, Stack, Text } from '@mantine/core';

import type { ServerMetrics } from '@dashboard/contracts';

import { formatTemp } from './format';
import classes from './health.module.css';

/** Renders nothing when the list is empty. */
export function SensorList({ sensors }: { sensors: ServerMetrics['sensors'] }) {
  if (sensors.length === 0) return null;

  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed">
        Sensors
      </Text>
      {sensors.map((sensor) => (
        <Group key={sensor.sensorId} className={classes.item} justify="space-between" gap="xs" wrap="nowrap">
          <Group gap="xs" wrap="nowrap" miw={0}>
            <Text size="xs" fw={500} truncate title={sensor.sensorId}>
              {sensor.sensorId}
            </Text>
            {!sensor.sensorId.startsWith(sensor.chip) && (
              <Badge size="xs" variant="light" color="gray">
                {sensor.chip}
              </Badge>
            )}
          </Group>
          <Text size="xs">{formatTemp(sensor.tempCelsius)}</Text>
        </Group>
      ))}
    </Stack>
  );
}
