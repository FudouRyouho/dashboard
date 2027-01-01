import { Badge, Group, ScrollArea, Text } from '@mantine/core';
import { IconHeart } from '@tabler/icons-react';

import type { ServerMetrics } from '@dashboard/contracts';
import { EmptyState } from '../../components/EmptyState';
import { realDisks } from '../../data/insights';

import { DiskUsageList } from './DiskUsageList';
import { MetricBars } from './MetricBars';
import { NetworkInterfacesList } from './NetworkInterfacesList';
import { SensorList } from './SensorList';
import classes from './health.module.css';

interface SystemHealthBaseProps {
  metrics: (ServerMetrics & { integrationName: string })[];
  error?: { message: string; reason?: string } | null;
}

export function SystemHealthBase({ metrics, error }: SystemHealthBaseProps) {
  if (metrics.length === 0) {
    return (
      <EmptyState
        icon={<IconHeart size={36} />}
        hint="No server monitored. Add Prometheus in Settings."
        error={error}
      />
    );
  }

  return (
    <ScrollArea h="100%" type="auto" style={{ minHeight: 0 }}>
      <div className={classes.cards}>
        {metrics.map((metric, index) => (
          <ServerMetricsCard key={`${metric.server}-${index}`} metric={metric} />
        ))}
      </div>
    </ScrollArea>
  );
}

function ServerMetricsCard({ metric }: { metric: SystemHealthBaseProps['metrics'][number] }) {
  return (
    <article className={classes.card}>
      <Group justify="space-between" gap="xs" mb={4} wrap="nowrap">
        <Group gap={8} wrap="nowrap" miw={0} align="baseline">
          <Text component="h3" fw={600} size="md" m={0} truncate title={metric.integrationName}>
            {metric.integrationName}
          </Text>
          <Text size="xs" c="dimmed" truncate title={metric.server}>
            {metric.server}
          </Text>
        </Group>
        <Badge size="xs" color="green">
          Online
        </Badge>
      </Group>

      <div className={classes.blocks}>
        <MetricBars metric={metric} />
        <DiskUsageList disks={realDisks(metric.disks)} />
        <NetworkInterfacesList network={metric.network} />
        <SensorList sensors={metric.sensors} />
      </div>
    </article>
  );
}
