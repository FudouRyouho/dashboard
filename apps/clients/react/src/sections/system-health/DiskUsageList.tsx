import { Badge, Group, Progress, Stack, Text } from '@mantine/core';

import type { ServerMetrics } from '@dashboard/contracts';
import { formatBytes } from '@dashboard/core';

import { formatBytesPerSec } from './format';
import { progressColor } from './health-colors';
import classes from './health.module.css';

/** Renders nothing when the list is empty. */
export function DiskUsageList({ disks }: { disks: ServerMetrics['disks'] }) {
  if (disks.length === 0) return null;

  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed">
        Disks
      </Text>
      {disks.map((disk) => (
        <div key={disk.mountpoint} className={classes.item}>
          <Group justify="space-between" gap="xs" wrap="nowrap">
            <Group gap="xs" wrap="nowrap" miw={0}>
              <Text size="xs" fw={500} truncate title={disk.mountpoint}>
                {disk.mountpoint}
              </Text>
              <Badge size="xs" variant="light" color={disk.isSystemMount ? 'blue' : 'gray'}>
                {disk.fstype}
              </Badge>
            </Group>
            <Text size="xs" style={{ flexShrink: 0 }}>
              {disk.usagePercent?.toFixed(1) ?? '—'}%
            </Text>
          </Group>
          <Progress
            my={4}
            size="sm"
            value={disk.usagePercent ?? 0}
            color={progressColor(disk.usagePercent ?? 0)}
            aria-label={`${disk.mountpoint} usage`}
          />
          <Group className={classes.detail} justify="space-between" gap="xs">
            <Text size="xs" c="dimmed">
              Used: {formatBytes(disk.totalBytes && disk.availableBytes ? disk.totalBytes - disk.availableBytes : 0)}
            </Text>
            <Text size="xs" c="dimmed">
              Free: {formatBytes(disk.availableBytes ?? 0)}
            </Text>
            <Text size="xs" c="dimmed">
              R: {formatBytesPerSec(disk.readBytesPerSec)} W: {formatBytesPerSec(disk.writeBytesPerSec)}
            </Text>
          </Group>
        </div>
      ))}
    </Stack>
  );
}
