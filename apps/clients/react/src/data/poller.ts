interface PollerOptions<T> {
  load: () => Promise<T>;
  /** Pause between the end of a load and the next one; null loads only once. */
  intervalMs: number | null;
  onData: (data: T) => void;
  onError: (error: Error) => void;
  /** While true, scheduled loads are skipped until `wake` is called. The first load always runs. */
  isHidden: () => boolean;
}

export function startPoller<T>({ load, intervalMs, onData, onError, isHidden }: PollerOptions<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let stopped = false;

  const run = async () => {
    running = true;
    try {
      const data = await load();
      if (!stopped) onData(data);
    } catch (error) {
      if (!stopped) onError(error as Error);
    }
    running = false;
    schedule();
  };

  const schedule = () => {
    if (stopped || intervalMs === null) return;
    timer = setTimeout(() => {
      if (!isHidden()) void run();
    }, intervalMs);
  };

  void run();

  return {
    /** Loads at once unless a load is already in flight. */
    wake() {
      if (stopped || running || intervalMs === null) return;
      clearTimeout(timer);
      void run();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
