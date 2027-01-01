import type { ReactNode } from 'react';
import { Badge, Center, Loader, Tooltip, VisuallyHidden } from '@mantine/core';

import type { Polled } from '../data/usePolled';
import type { PageId } from './PageNav';

interface SectionSlotProps {
  state: Polled<unknown>;
  className?: string;
  /** Heading read by assistive technology; the design shows no titles. */
  title: string;
  /** Marks the section where a swipe page starts. */
  page?: PageId;
  /** Names of the sources that failed while others answered. */
  failed?: string[];
  children: ReactNode;
}

/** Shows a loader until the first answer, and flags data that could not be refreshed. */
export function SectionSlot({ state, className, title, page, failed = [], children }: SectionSlotProps) {
  const stale = state.error && state.data !== null;
  const notice = [
    stale ? (state.error?.reason ?? state.error?.message) : null,
    failed.length > 0 ? `Could not refresh: ${failed.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <section className={className} aria-label={title} data-page={page}>
      <VisuallyHidden component="h2">{title}</VisuallyHidden>
      {state.loading ? (
        <Center h="100%" mih={80}>
          <Loader size="sm" aria-label="Loading" />
        </Center>
      ) : (
        children
      )}
      {notice && (
        <Tooltip label={notice} withArrow>
          <Badge
            size="xs"
            color={stale ? 'red' : 'orange'}
            pos="absolute"
            right={8}
            bottom={6}
            tabIndex={0}
            aria-label={notice}
          >
            {stale ? 'Not updating' : `${failed.length} source${failed.length > 1 ? 's' : ''} failing`}
          </Badge>
        </Tooltip>
      )}
    </section>
  );
}
