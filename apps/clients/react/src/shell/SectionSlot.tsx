import type { ReactNode } from 'react';
import { Badge, Center, Loader, Tooltip } from '@mantine/core';

import type { Polled } from '../data/usePolled';

interface SectionSlotProps {
  state: Polled<unknown>;
  className?: string;
  children: ReactNode;
}

/** Shows a loader until the first answer, and flags data that could not be refreshed. */
export function SectionSlot({ state, className, children }: SectionSlotProps) {
  return (
    <div className={className}>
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
    </div>
  );
}
