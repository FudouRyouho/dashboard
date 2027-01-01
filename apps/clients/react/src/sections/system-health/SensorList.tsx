import { useState } from 'react';
import { Anchor, Badge, Group, Stack, Text } from '@mantine/core';

import type { ServerMetrics } from '@dashboard/contracts';

import { readableSensors } from '../../data/insights';
import { formatTemp } from './format';
import classes from './health.module.css';

const SHOWN = 4;

/** The hottest readable sensors first; the rest on demand. Renders nothing without readings. */
export function SensorList({ sensors }: { sensors: ServerMetrics['sensors'] }) {
  const [all, setAll] = useState(false);
  const readable = readableSensors(sensors);
  if (readable.length === 0) return null;

  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed">
        Sensors
      </Text>
      {(all ? readable : readable.slice(0, SHOWN)).map((sensor) => (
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
      {readable.length > SHOWN && (
        <Anchor component="button" type="button" size="xs" ta="left" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${readable.length}`}
        </Anchor>
      )}
    </Stack>
  );
}
