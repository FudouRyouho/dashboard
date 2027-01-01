import { useEffect, useState } from 'react';

import { startPoller } from './poller';

export interface Polled<T> {
  /** Last successful answer; a later failure keeps it. */
  data: T | null;
  /** Failure of the latest load; cleared by the next success. */
  error: { message: string; reason?: string } | null;
  /** True until the first load settles. */
  loading: boolean;
}

/** Keeps `data` fresh while the page is visible. `load` must be a stable reference. */
export function usePolled<T>(load: () => Promise<T | null>, intervalMs: number | null): Polled<T> {
  const [state, setState] = useState<Polled<T>>({ data: null, error: null, loading: true });

  useEffect(() => {
    const poller = startPoller({
      load,
      intervalMs,
      onData: (data) => setState({ data, error: null, loading: false }),
      onError: (error) =>
        setState((previous) => ({
          data: previous.data,
          error: {
            message: error.message,
            reason: (error.cause as { code?: string } | undefined)?.code,
          },
          loading: false,
        })),
      isHidden: () => document.hidden,
    });
    const onVisible = () => {
      if (!document.hidden) poller.wake();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      poller.stop();
    };
  }, [load, intervalMs]);

  return state;
}
