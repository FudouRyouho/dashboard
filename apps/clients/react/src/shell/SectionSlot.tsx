import type { ReactNode } from 'react';
import { Badge, Center, Loader, Tooltip, VisuallyHidden } from '@mantine/core';

import type { Polled } from '../data/usePolled';

interface SectionSlotProps {
  state: Polled<unknown>;
  className?: string;
  /** Heading read by assistive technology; the design shows no titles. */
  title: string;
  children: ReactNode;
}

/** Shows a loader until the first answer, and flags data that could not be refreshed. */
export function SectionSlot({ state, className, title, children }: SectionSlotProps) {
  return (
    <section className={className} aria-label={title}>
      <VisuallyHidden component="h2">{title}</VisuallyHidden>
      {state.loading ? (
        <Center h="100%" mih={80}>
          <Loader size="sm" aria-label="Loading" />
        </Center>
      ) : (
        children
      )}
      {state.error && state.data !== null && (
        <Tooltip label={state.error.reason ?? state.error.message} withArrow>
          <Badge size="xs" color="red" pos="absolute" right={8} bottom={6}>
            Not updating
          </Badge>
        </Tooltip>
      )}
    </section>
  );
}
