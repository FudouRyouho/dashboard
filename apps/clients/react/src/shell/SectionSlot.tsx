import type { ReactNode } from 'react';
import { Badge, Center, Group, Loader, Stack, Tooltip, VisuallyHidden } from '@mantine/core';

import { DataAge, type DataSource } from '../components/DataAge';
import type { Polled } from '../data/usePolled';
import type { PageId } from './PageNav';
import { SectionBoundary } from './SectionBoundary';

interface SectionSlotProps {
  state: Polled<unknown>;
  className?: string;
  /** Heading read by assistive technology; the design shows no titles. */
  title: string;
  /** Marks the section where a swipe page starts. */
  page?: PageId;
  /** Names of the sources that failed while others answered. */
  failed?: string[];
  /** Integrations behind the block; with them the block ends in a status line with the data age. */
  sources?: DataSource[];
  /** A function receives the status line, for a block that places it in its own footer. */
  children: ReactNode | ((line: ReactNode) => ReactNode);
}

/** Shows a loader until the first answer, and flags data that could not be refreshed. */
export function SectionSlot({ state, className, title, page, failed = [], sources = [], children }: SectionSlotProps) {
  const stale = state.error && state.data !== null;
  const notice = [
    stale ? (state.error?.reason ?? state.error?.message) : null,
    failed.length > 0 ? `Could not refresh: ${failed.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('. ');

  const placed = typeof children === 'function';
  const badge = notice && (
    <Tooltip label={notice} withArrow>
      <Badge
        size="xs"
        color={stale ? 'red' : 'orange'}
        {...(sources.length === 0 && { pos: 'absolute', right: 8, bottom: 6 })}
        style={{ flexShrink: 0 }}
        tabIndex={0}
        aria-label={notice}
      >
        {stale ? 'Not updating' : `${failed.length} source${failed.length > 1 ? 's' : ''} failing`}
      </Badge>
    </Tooltip>
  );
  const line = sources.length > 0 && (
    <Group gap={8} wrap="nowrap" style={{ flex: 1 }}>
      {badge}
      <DataAge sources={sources} />
    </Group>
  );

  return (
    <section className={className} aria-label={title} data-page={page}>
      <VisuallyHidden component="h2">{title}</VisuallyHidden>
      <SectionBoundary resetKey={state.data}>
        {state.loading ? (
          <Center h="100%" mih={80}>
            <Loader size="sm" aria-label="Loading" />
          </Center>
        ) : placed ? (
          children(line)
        ) : line ? (
          <Stack gap={0} h="100%">
            <div style={{ flex: 1, minHeight: 0 }}>{children}</div>
            <Group px={4} wrap="nowrap">
              {line}
            </Group>
          </Stack>
        ) : (
          children
        )}
      </SectionBoundary>
      {!line && badge}
    </section>
  );
}
