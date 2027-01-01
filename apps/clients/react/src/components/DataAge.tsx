import { Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';

import type { ResultStatus } from '@dashboard/contracts';

export interface DataSource {
  integration: { id: string; name: string };
  status?: ResultStatus | null;
}

/**
 * How old the block's data is, whether it was just obtained or is cached. It says nothing about the
 * source answering now.
 */
export function DataAge({ sources }: { sources: DataSource[] }) {
  if (sources.length === 0) return null;

  const obtained = sources.flatMap((source) => source.status?.data?.obtainedAt ?? []);
  // The oldest one: a fresh source must not hide a stale one.
  const oldest = obtained.length > 0 ? Math.min(...obtained.map((at) => Date.parse(at))) : null;

  return (
    <Tooltip
      withArrow
      events={{ hover: true, focus: true, touch: true }}
      label={
        <Stack gap={0}>
          {sources.map((source) => (
            <Text key={source.integration.id} size="xs">
              {detail(source)}
            </Text>
          ))}
        </Stack>
      }
    >
      <UnstyledButton ml="auto">
        <Text component="span" size="xs" c="dimmed">
          {oldest === null ? 'No data yet' : `Updated ${timeSince(oldest)}`}
        </Text>
      </UnstyledButton>
    </Tooltip>
  );
}

function detail({ integration, status }: DataSource): string {
  const at = status?.data?.obtainedAt;
  const age = at ? `updated ${timeSince(Date.parse(at))}` : 'no data yet';
  const failure =
    status?.attempt?.outcome === 'failure' ? `, last refresh failed (${status.attempt.reason})` : '';
  return `${integration.name}: ${age}${failure}`;
}

function timeSince(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}
