import { Progress, Text } from '@mantine/core';

import type { ServerMetrics } from '@dashboard/contracts';
import { formatBytes } from '@dashboard/core';

import { formatTemp } from './format';
import { progressColor } from './health-colors';
import classes from './health.module.css';

/** The temperature bar hides when no sensor reports. */
export function MetricBars({ metric }: { metric: ServerMetrics }) {
  const { usagePercent: cpu, temperatureCelsius: temp } = metric.cpu;
  const ram = metric.memory.usagePercent;

  return (
    <div>
      <Meter label="CPU" value={cpu} text={formatPercent(cpu)} />
      {temp !== null && <Meter label="Temp" value={temp} text={formatTemp(temp)} />}
      <Meter label="RAM" value={ram} text={formatPercent(ram)} />
      <Text size="xs" c="dimmed">
        Total {formatBytes(metric.memory.totalBytes ?? 0)} · Available{' '}
        {formatBytes(metric.memory.availableBytes ?? 0)}
      </Text>
    </div>
  );
}

function formatPercent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

function Meter({ label, value, text }: { label: string; value: number | null; text: string }) {
  const filled = Math.min(Math.max(value ?? 0, 0), 100);
  return (
    <div className={classes.meter}>
      <Text size="xs" fw={600}>
        {label}
      </Text>
      <Progress
        value={filled}
        color={progressColor(filled)}
        size="sm"
        aria-label={`${label} ${text}`}
      />
      <Text size="xs" ta="right">
        {text}
      </Text>
    </div>
  );
}
