// Adapted from Homarr (Apache-2.0) and modified. See THIRD-PARTY-NOTICES.md at the repository root.
import { Box, Divider, Group, Stack, Text, Tooltip } from '@mantine/core';

import { formatBytes } from '@dashboard/core';

import { type DownloadState, stateColorMap } from './downloads-colors';
import classes from '../../components/tables.module.css';

interface TorrentNameCellProps {
  name: string;
  state: DownloadState;
  size: number;
  progress: number;
  /** Empty string / undefined hides the category row of the hover-card. */
  category?: string;
}

/** What the name cell shows on hover; the row menu shows it where hover does not exist. */
export function TorrentCard({
  name,
  state,
  size,
  progress,
  category,
}: TorrentNameCellProps) {
  return (
    <Stack gap={2}>
      <Text size="xs" fw={600}>
        {name}
      </Text>
      <Divider my={2} />
      <Group gap={4} justify="space-between">
        <Text size="xs" c="dimmed">
          Size
        </Text>
        <Text size="xs" fw={500}>
          {formatBytes(size * progress)} / {formatBytes(size)}
        </Text>
      </Group>
      <Group gap={4} justify="space-between">
        <Text size="xs" c="dimmed">
          State
        </Text>
        <Text size="xs" fw={500}>
          {state}
        </Text>
      </Group>
      {category && (
        <Group gap={4} justify="space-between">
          <Text size="xs" c="dimmed">
            Category
          </Text>
          <Text size="xs" fw={500}>
            {category}
          </Text>
        </Group>
      )}
    </Stack>
  );
}

export function TorrentNameCell({ name, state, size, progress, category }: TorrentNameCellProps) {
  return (
    <Tooltip
      label={
        <TorrentCard
          name={name}
          state={state}
          size={size}
          progress={progress}
          category={category}
        />
      }
      multiline
      w={300}
      withArrow
      position="bottom-start"
      openDelay={400}
      color="dark"
    >
      <Group gap={6} wrap="nowrap" style={{ overflow: 'hidden' }}>
        <Box
          w={8}
          h={8}
          style={{
            borderRadius: '50%',
            backgroundColor: `var(--mantine-color-${stateColorMap[state]}-filled)`,
            flexShrink: 0,
          }}
        />
        <Text size="sm" truncate fw={500} className={classes.name}>
          {name}
        </Text>
      </Group>
    </Tooltip>
  );
}
