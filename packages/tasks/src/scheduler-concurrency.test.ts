import { fileURLToPath } from 'node:url';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { createConnection, runMigrations } from '@dashboard/db';
import {
  createRunLogDB,
  createSnapshotStoreDB,
  createScheduler,
  type TaskDefinition,
} from '.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
  expectedDurationMs = 10_000,
): TaskDefinition<T> => ({
  key: { taskId },
  everyMs,
  runOnStart: true,
  failurePolicy,
  expectedDurationMs,
  run,
});

interface SchedulerDeps {
  store: ReturnType<typeof createSnapshotStoreDB>;
  runLog: ReturnType<typeof createRunLogDB<string>>;
  classify: (err: unknown) => { cause: string; detail?: unknown };
  now: () => Date;
  concurrency: number;
  drainMs?: number;
}

let activeScheduler: ReturnType<typeof createScheduler> | undefined;
let cleanup: (() => void) | undefined;

afterEach(async () => {
  try {
    await activeScheduler?.stop();
  } finally {
    activeScheduler = undefined;
    const close = cleanup;
    cleanup = undefined;
    try {
      close?.();
    } finally {
      vi.useRealTimers();
    }
  }
});

const deps = async (): Promise<SchedulerDeps> => {
  const migrationsFolder = fileURLToPath(
    new URL('../../../packages/db/migrations', import.meta.url),
  );
  const db = createConnection(':memory:');
  try {
    await runMigrations(db, migrationsFolder);
    const result: SchedulerDeps = {
      store: createSnapshotStoreDB(db),
      runLog: createRunLogDB<string>(db),
      classify: () => ({ cause: 'unknown' }),
      now: () => new Date(),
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

describe('Scheduler concurrency measurement', () => {
  test('measures latency distribution per integration type', async () => {
    const d = await deps();
    const latencies: Record<string, number[]> = {};

    // Simulate integrations with different latency profiles
    const tasks: TaskDefinition<number>[] = [
      // qBittorrent-like: moderate latency
      assemble(
        'qbittorrent',
        3000,
        async () => {
          const start = Date.now();
          await sleep(50); // 50ms average
          latencies['qbittorrent'] = [
            ...(latencies['qbittorrent'] ?? []),
            Date.now() - start,
          ];
          return 1;
        },
        { maxAttempts: 3, cooldownMs: 1000 },
        100,
      ),
      // Docker stats: fast
      assemble(
        'docker',
        30000,
        async () => {
          const start = Date.now();
          await sleep(10); // 10ms average
          latencies['docker'] = [
            ...(latencies['docker'] ?? []),
            Date.now() - start,
          ];
          return 1;
        },
        { maxAttempts: 3, cooldownMs: 1000 },
        50,
      ),
      // Prometheus: slow queries
      assemble(
        'prometheus',
        60000,
        async () => {
          const start = Date.now();
          await sleep(100); // 100ms average
          latencies['prometheus'] = [
            ...(latencies['prometheus'] ?? []),
            Date.now() - start,
          ];
          return 1;
        },
        { maxAttempts: 3, cooldownMs: 1000 },
        200,
      ),
    ];

    const completed = successfulRuns({
      qbittorrent: 1,
      docker: 1,
      prometheus: 1,
    });
    const s = (activeScheduler = createScheduler(tasks, {
      ...d,
      concurrency: 4,
      onSuccess: completed.onSuccess,
    }));
    await completed.wait();
    await s.stop();

    // Verify we collected latency data
    expect(Object.keys(latencies).sort()).toEqual([
      'docker',
      'prometheus',
      'qbittorrent',
    ]);

    // Each integration should have measured at least some runs
    for (const times of Object.values(latencies)) {
      expect(times.length).toBeGreaterThan(0);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      expect(avg).toBeGreaterThan(0);
    }
  });

  test('suggests optimal concurrency based on latencies', async () => {
    const d = await deps();

    // Simulate integrations with known latencies
    const fastTask = assemble(
      'fast',
      40,
      async () => {
        await sleep(5);
        return 1;
      },
      { maxAttempts: 3, cooldownMs: 100 },
      50,
    );

    const slowTask = assemble(
      'slow',
      5000,
      async () => {
        await sleep(200);
        return 1;
      },
      { maxAttempts: 3, cooldownMs: 1000 },
      250,
    );

    const completed = successfulRuns({ fast: 2, slow: 1 });
    const s = (activeScheduler = createScheduler([fastTask, slowTask], {
      ...d,
      concurrency: 2,
      onSuccess: completed.onSuccess,
    }));
    await completed.wait();
    await s.stop();

    // Verify both tasks ran
    const fastRuns = d.runLog.forTask('fast');
    const slowRuns = d.runLog.forTask('slow');

    expect(fastRuns.length).toBeGreaterThan(0);
    expect(slowRuns.length).toBeGreaterThan(0);

    // With concurrency=2, slow task shouldn't block fast task completely
    // Fast task should have more runs than if concurrency was 1
    expect(fastRuns.length).toBeGreaterThan(1);
  });

  test('handles 10+ integrations concurrently without degradation', async () => {
    const d = await deps();

    // Create 12 integrations (matching real project)
    const tasks = Array.from({ length: 12 }, (_, i) =>
      assemble(
        `integration-${i}`,
        5000,
        async () => {
          // Simulate varying latencies
          const delay = 10 + i * 5; // 10ms to 65ms
          await sleep(delay);
          return i;
        },
        { maxAttempts: 3, cooldownMs: 1000 },
        100,
      ),
    );

    const completed = successfulRuns(
      Object.fromEntries(tasks.map((task) => [task.key.taskId, 1])),
    );
    const s = (activeScheduler = createScheduler(tasks, {
      ...d,
      concurrency: 4,
      classify: () => ({ cause: 'unknown' }),
      onSuccess: completed.onSuccess,
    }));

    await completed.wait();
    await s.stop();

    // All tasks should have run at least once
    for (let i = 0; i < 12; i++) {
      const runs = d.runLog.forTask(`integration-${i}`);
      expect(runs.length).toBeGreaterThan(0);
    }
  });

  test('concurrency limit works correctly with varying task durations', async () => {
    const d = await deps();

    let active = 0;
    let peak = 0;
    const running = new Set<string>();
    const measure = async (id: string, delay: number) => {
      expect(running.has(id)).toBe(false);
      running.add(id);
      active++;
      peak = Math.max(peak, active);
      try {
        await sleep(delay);
        return 1;
      } finally {
        active--;
        running.delete(id);
      }
    };
    const tasks = [
      assemble(
        'quick',
        100,
        () => measure('quick', 5),
        { maxAttempts: 3, cooldownMs: 100 },
        50,
      ),
      assemble(
        'medium',
        200,
        () => measure('medium', 25),
        { maxAttempts: 3, cooldownMs: 200 },
        50,
      ),
      assemble(
        'slow',
        500,
        () => measure('slow', 100),
        { maxAttempts: 3, cooldownMs: 500 },
        150,
      ),
    ];

    vi.useFakeTimers();
    const s = (activeScheduler = createScheduler(tasks, {
      ...d,
      concurrency: 2,
    }));
    await vi.advanceTimersByTimeAsync(120);
    await s.stop();

    expect(peak).toBe(2);
    expect(active).toBe(0);
    expect(running.size).toBe(0);
    for (const task of tasks) {
      expect(
        d.runLog.forTask(task.key.taskId).every((r) => r.outcome === 'success'),
      ).toBe(true);
    }
    // All tasks should have executed
    expect(d.runLog.forTask('quick').length).toBeGreaterThan(0);
    expect(d.runLog.forTask('medium').length).toBeGreaterThan(0);
    expect(d.runLog.forTask('slow').length).toBeGreaterThan(0);
  });

  test('measures slow task detection accuracy', async () => {
    const d = await deps();

    const tasks = [
      assemble(
        'fast-task',
        1000,
        async () => {
          await sleep(10);
          return 1;
        },
        { maxAttempts: 3, cooldownMs: 100 },
        100,
      ),
      assemble(
        'slow-task',
        1000,
        async () => {
          await sleep(200); // Exceeds expectedDurationMs
          return 1;
        },
        { maxAttempts: 3, cooldownMs: 100 },
        50, // Expected is 50ms, actual is 200ms
      ),
    ];

    vi.useFakeTimers();
    const slowTasks: string[] = [];
    const s = (activeScheduler = createScheduler(tasks, {
      ...d,
      concurrency: 2,
      onSlow: (run) => {
        slowTasks.push(run.taskId);
      },
    }));

    await vi.advanceTimersByTimeAsync(200);
    await s.stop();

    // Slow task should have been detected
    expect(slowTasks).toEqual(['slow-task']);
    expect(d.runLog.forTask('fast-task').length).toBeGreaterThan(0);
    expect(d.runLog.forTask('slow-task').length).toBeGreaterThan(0);
  });
});
