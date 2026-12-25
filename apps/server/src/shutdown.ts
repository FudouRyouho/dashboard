import type { AppLogger } from './trpc';

interface ShutdownOptions {
  log: Pick<AppLogger, 'error' | 'info'>;
  /** Must be shorter than the stop timeout of the supervisor (Docker, systemd). */
  timeoutMs: number;
  signals?: { on(signal: string, listener: () => void): unknown };
  exit?: (code: number) => void;
}

/**
 * On the first SIGTERM or SIGINT, runs `close` and exits: 0 when it finishes,
 * 1 when it fails or exceeds `timeoutMs`. Later signals are ignored.
 */
export function closeOnSignal(
  close: () => Promise<unknown>,
  {
    log,
    timeoutMs,
    signals = process,
    exit = (code) => process.exit(code),
  }: ShutdownOptions,
): void {
  let stopping = false;

  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'Shutting down');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        close(),
        new Promise((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error(`Shutdown exceeded ${timeoutMs} ms`)),
            timeoutMs,
          );
        }),
      ]);
      log.info({ signal }, 'Shutdown complete');
      exit(0);
    } catch (err) {
      log.error({ err }, 'Shutdown failed');
      exit(1);
    } finally {
      clearTimeout(timeout);
    }
  };

  for (const signal of ['SIGTERM', 'SIGINT']) {
    signals.on(signal, () => void stop(signal));
  }
}
