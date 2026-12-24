import { fileURLToPath } from 'node:url';
import { describe, test, expect, afterEach, vi } from 'vitest';
import { createConnection, runMigrations } from '@dashboard/db';
import {
  createRunLogDB,
  createSnapshotStoreDB,
  createScheduler,
  type SnapshotKey,
  type TaskDefinition,
} from '.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const key = (taskId: string): SnapshotKey<number> => ({ taskId });
const until = (ready: () => boolean) =>
  vi.waitFor(() => expect(ready()).toBe(true), { interval: 5, timeout: 2000 });
const waitForSignal = async (signal: Promise<void>, timeoutMs = 8000) => {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      signal,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new Error(
                `Timed out waiting for scheduler completion after ${timeoutMs}ms`,
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
};

const successfulRuns = (required: Record<string, number>) => {
  const counts = new Map<string, number>();
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });

  return {
    onSuccess: ({ taskId }: { taskId: string }) => {
      counts.set(taskId, (counts.get(taskId) ?? 0) + 1);
      if (
        Object.entries(required).every(
          ([id, count]) => (counts.get(id) ?? 0) >= count,
        )
      ) {
        finish();
      }
    },
    wait: () => waitForSignal(done),
  };
};

const assemble = <T>(
  taskId: string,
  everyMs: number,
  run: (signal: AbortSignal) => Promise<T>,
  failurePolicy = { maxAttempts: 3, cooldownMs: 60_000 },
): TaskDefinition<T> => ({
  key: { taskId },
  everyMs,
  runOnStart: true,
  failurePolicy,
  expectedDurationMs: 10_000,
  run,
});

let scheduler: ReturnType<typeof createScheduler> | undefined;
let cleanup: (() => void) | undefined;

afterEach(async () => {
  try {
    await scheduler?.stop();
  } finally {
    scheduler = undefined;
    const close = cleanup;
    cleanup = undefined;
    try {
      close?.();
    } finally {
      vi.useRealTimers();
    }
  }
});

const deps = async () => {
  const migrationsFolder = fileURLToPath(
    new URL('../../../packages/db/migrations', import.meta.url),
  );
  const db = createConnection(':memory:');
  try {
    await runMigrations(db, migrationsFolder);
    const result = {
      store: createSnapshotStoreDB(db),
      runLog: createRunLogDB<string>(db),
      classify: () => ({ cause: 'unreachable' as const }),
      now: function () {
        return new Date();
      },
      concurrency: 4,
      drainMs: 300,
    };
    cleanup = () => db.$client.close();
    return result;
  } catch (error) {
    db.$client.close();
    throw error;
  }
};

describe('Scheduler', () => {
  describe('concurrency', () => {
    test('prevents concurrent execution of the same task', async () => {
      const d = await deps();
      let lives = 0;
      let peak = 0;
      const def = assemble('a', 30, async () => {
        lives++;
        peak = Math.max(peak, lives);
        await sleep(120);
        lives--;
        return 1;
      });
      const completed = successfulRuns({ a: 2 });
      const s = (scheduler = createScheduler<string>([def], {
        ...d,
        onSuccess: completed.onSuccess,
      }));
      await completed.wait();
      await s.stop();
      expect(peak).toBe(1);
      expect(lives).toBe(0);
      expect(d.runLog.forTask('a').length).toBeGreaterThanOrEqual(2);
    });

    test('concurrency limit bounds running tasks', async () => {
      const d = await deps();
      let lives = 0;
      let peak = 0;
      const tasks = Array.from({ length: 10 }, (_, i) =>
        assemble(`t${i}`, 60_000, async () => {
          lives++;
          peak = Math.max(peak, lives);
          await sleep(80);
          lives--;
          return i;
        }),
      );
      const completed = successfulRuns(
        Object.fromEntries(tasks.map((task) => [task.key.taskId, 1])),
      );
      const s = (scheduler = createScheduler<string>(tasks, {
        ...d,
        concurrency: 3,
        onSuccess: completed.onSuccess,
      }));
      await completed.wait();
      await s.stop();
      expect(peak).toBe(3);
      expect(lives).toBe(0);
      expect(
        peak <= 3,
        `global peak was ${peak}, with a ceiling of 3`,
      ).toBeTruthy();
    });
  });

  describe('snapshot', () => {
    test('only successful runs write to snapshot store', async () => {
      const d = await deps();
      let n = 0;
      const def = assemble(
        'b',
        40,
        async () => {
          n++;
          if (n > 1) throw new Error('boom');
          return 42;
        },
        { maxAttempts: 3, cooldownMs: 60_000 },
      );
      const s = (scheduler = createScheduler<string>([def], d));
      await until(() =>
        d.runLog.forTask('b').some((r) => r.outcome === 'failure'),
      );
      await s.stop();
      const snapshot = d.store.get(key('b'));
      expect(snapshot?.data).toBe(42);
      expect(
        d.runLog.forTask('b').some((r) => r.outcome === 'failure'),
        'failures should be logged',
      ).toBeTruthy();
    });
  });

  describe('abort handling', () => {
    test('stop() cancels in-flight run and marks as aborted', async () => {
      const d = await deps();
      let started = false;
      let aborted = false;
      const def = assemble('c', 1000, async (signal) => {
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(new Error('AbortError'));
            },
            { once: true },
          );
          started = true;
        });
        return 1;
      });
      const s = (scheduler = createScheduler<string>([def], d));
      await until(() => started);
      await s.stop();
      await until(() => d.runLog.last('c')?.outcome === 'aborted');
      expect(aborted).toBe(true);
      expect(d.runLog.forTask('c')).toHaveLength(1);
      expect(d.runLog.last('c')?.outcome).toBe('aborted');
      expect(d.store.get(key('c'))).toBe(undefined);
    });
  });

  describe('failure policy', () => {
    test('after max attempts, task respects cooldown period', async () => {
      const d = await deps();
      vi.useFakeTimers();
      let attempts = 0;
      const def = assemble(
        'd',
        30,
        async () => {
          attempts++;
          throw new Error('boom');
        },
        { maxAttempts: 3, cooldownMs: 300 },
      );
      const s = (scheduler = createScheduler<string>([def], d));
      await vi.advanceTimersByTimeAsync(60);
      expect(attempts).toBe(3);
      expect(d.runLog.forTask('d')).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(299);
      expect(attempts).toBe(3);
      expect(d.runLog.forTask('d')).toHaveLength(3);
      expect(d.store.get(key('d'))).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(attempts).toBe(4);
      expect(d.runLog.forTask('d')).toHaveLength(4);
      expect(d.runLog.forTask('d').every((r) => r.outcome === 'failure')).toBe(
        true,
      );
      await s.stop();
    });

    test('successful run resets failure counter', async () => {
      const d = await deps();
      vi.useFakeTimers();
      let n = 0;
      let failAgain = false;
      const def = assemble(
        'e',
        30,
        async () => {
          n++;
          if (n === 1 || failAgain) throw new Error('fails');
          return n;
        },
        { maxAttempts: 2, cooldownMs: 60_000 },
      );
      const s = (scheduler = createScheduler<string>([def], d));
      await vi.advanceTimersByTimeAsync(60);
      expect(n).toBe(3);
      const outcomes = [
        ...d.runLog.forTask('e').map((r) => r.outcome),
      ].reverse();
      expect(outcomes).toEqual(['failure', 'success', 'success']);
      expect(d.store.get(key('e'))?.data).toBe(3);
      failAgain = true;
      await vi.advanceTimersByTimeAsync(30);
      expect(n).toBe(4);
      await vi.advanceTimersByTimeAsync(30);
      expect(n).toBe(5);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(n).toBe(5);
      expect(d.runLog.forTask('e')).toHaveLength(5);
      expect(d.store.get(key('e'))?.data).toBe(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(n).toBe(6);
      await s.stop();
    });

    test('zero cooldown retries immediately after max attempts', async () => {
      const d = await deps();
      vi.useFakeTimers();
      let attempts = 0;
      const def = assemble(
        'immediate-retry',
        30,
        async () => {
          attempts++;
          throw new Error('boom');
        },
        { maxAttempts: 2, cooldownMs: 0 },
      );
      const s = (scheduler = createScheduler<string>([def], d));
      await vi.advanceTimersByTimeAsync(30);
      expect(attempts).toBe(2);
      await vi.advanceTimersByTimeAsync(29);
      expect(attempts).toBe(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempts).toBe(3);
      expect(d.runLog.forTask('immediate-retry')).toHaveLength(3);
      expect(
        d.runLog
          .forTask('immediate-retry')
          .every((r) => r.outcome === 'failure'),
      ).toBe(true);
      expect(d.store.get(key('immediate-retry'))).toBeUndefined();
      await s.stop();
    });

    test('single attempt triggers cooldown after failure', async () => {
      const d = await deps();
      vi.useFakeTimers();
      let attempts = 0;
      const def = assemble(
        'single-attempt',
        30,
        async () => {
          attempts++;
          throw new Error('boom');
        },
        { maxAttempts: 1, cooldownMs: 100 },
      );
      const s = (scheduler = createScheduler<string>([def], d));
      await vi.advanceTimersByTimeAsync(99);
      expect(attempts).toBe(1);
      expect(d.runLog.forTask('single-attempt')).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempts).toBe(1);
      await vi.advanceTimersByTimeAsync(19);
      expect(attempts).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempts).toBe(2);
      expect(d.runLog.forTask('single-attempt')).toHaveLength(2);
      expect(
        d.runLog
          .forTask('single-attempt')
          .every((r) => r.outcome === 'failure'),
      ).toBe(true);
      expect(d.store.get(key('single-attempt'))).toBeUndefined();
      await s.stop();
    });
  });
});
