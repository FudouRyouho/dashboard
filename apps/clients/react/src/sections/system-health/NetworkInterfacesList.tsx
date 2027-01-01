import { Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconDownload, IconUpload } from '@tabler/icons-react';

import type { ServerMetrics } from '@dashboard/contracts';

import { formatBytesPerSec } from './format';
import classes from './health.module.css';

/** Renders nothing when the list is empty. The total row shows only for two or more interfaces. */
export function NetworkInterfacesList({ network }: { network: ServerMetrics['network'] }) {
  if (network.length === 0) return null;

  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed">
        Network
      </Text>
      {network.map((net) => (
        <NetworkRow
          key={net.device}
          label={net.device}
          rx={net.rxBytesPerSec}
          tx={net.txBytesPerSec}
        />
      ))}
      {network.length > 1 && (
        <NetworkRow
          label="Total"
          rx={network.reduce((sum, n) => sum + (n.rxBytesPerSec ?? 0), 0)}
          tx={network.reduce((sum, n) => sum + (n.txBytesPerSec ?? 0), 0)}
        />
      )}
    </Stack>
  );
}

function NetworkRow({ label, rx, tx }: { label: string; rx: number | null; tx: number | null }) {
  return (
    <Group className={classes.item} justify="space-between" gap="xs">
      <Text size="xs" fw={500}>
        {label}
      </Text>
      <Group gap="md">
        <Tooltip label="Download" withArrow>
          <Text size="xs" c="blue">
            <IconDownload size={10} style={{ verticalAlign: 'middle', marginRight: 2 }} />
            {formatBytesPerSec(rx)}
          </Text>
        </Tooltip>
        <Tooltip label="Upload" withArrow>
          <Text size="xs" c="green">
            <IconUpload size={10} style={{ verticalAlign: 'middle', marginRight: 2 }} />
            {formatBytesPerSec(tx)}
          </Text>
        </Tooltip>
      </Group>
    </Group>
  );
}
