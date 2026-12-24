import { fileURLToPath } from 'node:url';
import { test, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { initializeDatabase } from '@dashboard/db';
import {
  createRunLogDB,
  createSnapshotStoreDB,
  createScheduler,
  type RunLog,
  type TaskDefinition,
  type TaskRun,
} from '.';
// Minimal clock for deterministic timestamp control in resume tests
class FakeClock {
  private current: number;
  constructor(start: number | Date = 0) {
    this.current = typeof start === 'number' ? start : start.getTime();
  }
  now = (): Date => new Date(this.current);
  advance(ms: number): void {
    this.current += ms;
  }
}

/** Wraps the real run log, keeping every record attempt (and its error) observable. */
function instrument<C extends string>(inner: RunLog<C>) {
  const attempts: { run: TaskRun<C>; error?: unknown }[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  const settle = () => {
    for (const w of waiters) if (attempts.length >= w.count) w.resolve();
  };
  /** Resolves once at least `count` record attempts (successful or not) happened. */
  const reached = (count: number) =>
    new Promise<void>((resolve) => {
      waiters.push({ count, resolve });
      settle();
    });
  const runLog: RunLog<C> = {
    ...inner,
    record(run) {
      const attempt: { run: TaskRun<C>; error?: unknown } = { run };
      attempts.push(attempt);
      try {
        inner.record(run);
      } catch (error) {
        attempt.error = error;
        throw error;
      } finally {
        settle();
      }
    },
  };
  return { runLog, attempts, reached };
}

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

/**
 * Test 6: Scheduler resume after clean stop/start
 * Invariant: After stopping and restarting the scheduler, every run is
 * recorded (no swallowed record failures) and prior history is preserved.
 *
 * Timers and the injected clock are both fake and advanced together, so each
 * tick is awaited explicitly instead of racing real sleeps. The restart happens
 * after simulated downtime: task_runs is keyed by (taskId, startedAt), so a
 * restart at the exact ms of the last recorded run would collide.
 */
test('scheduler resumes correctly after clean stop/start', async () => {
  const clock = new FakeClock(0);
  const tempPath = `./data/test-scheduler-resume-${randomUUID()}.sqlite`;
  const migrationsFolder = fileURLToPath(
    new URL('../../../packages/db/migrations', import.meta.url),
  );

  const connections: Awaited<ReturnType<typeof initializeDatabase>>[] = [];

  const build = async (db: Awaited<ReturnType<typeof initializeDatabase>>) => {
    const store = createSnapshotStoreDB(db);
    const log = instrument(createRunLogDB<string>(db));
    const scheduler = createScheduler<string>(
      [
        assemble('resume-task', 50, async () => String(clock.now().getTime()), {
          maxAttempts: 1,
          cooldownMs: 0,
        }),
      ],
      {
        store,
        runLog: log.runLog,
        classify: () => ({ cause: 'unreachable' as const }),
        now: clock.now,
        concurrency: 2,
        drainMs: 0,
      },
    );
    // runOnStart executes synchronously inside createScheduler: await its record.
    await log.reached(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(log.attempts.length).toBe(1);
    return { store, log, scheduler };
  };

  /** Advances fake timers and clock together; exactly one run must complete per step. */
  const tick = async (
    log: ReturnType<typeof instrument<string>>,
    ms: number,
  ) => {
    const before = log.attempts.length;
    const recorded = log.reached(before + 1);
    clock.advance(ms);
    await vi.advanceTimersByTimeAsync(ms);
    await recorded;
    // Drain remaining microtasks: no further attempt may sneak in.
    await vi.advanceTimersByTimeAsync(0);
    expect(log.attempts.length).toBe(before + 1);
  };

  const failures = (log: ReturnType<typeof instrument<string>>) =>
    log.attempts
      .filter((a) => a.error !== undefined)
      .map((a) => String(a.error));

  try {
    const db1 = await initializeDatabase({ path: tempPath, migrationsFolder });
    connections.push(db1);
    vi.useFakeTimers();
    const first = await build(db1);
    await tick(first.log, 50);
    await tick(first.log, 50);
    await tick(first.log, 50);
    await first.scheduler.stop();

    expect(failures(first.log), 'first scheduler record attempts').toEqual([]);
    const firstStarts = first.log.runLog
      .forTask('resume-task')
      .map((r) => r.startedAt.getTime());
    expect(firstStarts.sort((x, y) => x - y)).toEqual([0, 50, 100, 150]);

    // Simulated downtime, then restart on the same database file.
    clock.advance(10);
    const db2 = await initializeDatabase({ path: tempPath, migrationsFolder });
    connections.push(db2);
    const second = await build(db2);
    await tick(second.log, 50);
    await tick(second.log, 50);
    await tick(second.log, 50);
    await second.scheduler.stop();

    expect(failures(second.log), 'second scheduler record attempts').toEqual(
      [],
    );
    const allStarts = second.log.runLog
      .forTask('resume-task')
      .map((r) => r.startedAt.getTime());
    expect(allStarts.sort((x, y) => x - y)).toEqual([
      0, 50, 100, 150, 160, 210, 260, 310,
    ]);
    expect(second.log.runLog.forTask('resume-task')).toHaveLength(
      first.log.attempts.length + second.log.attempts.length,
    );

    const snapshot1 = first.store.get({ taskId: 'resume-task' });
    const snapshot2 = second.store.get({ taskId: 'resume-task' });
    expect(snapshot1).toBeDefined();
    expect(snapshot2).toBeDefined();
    expect(snapshot2!.obtainedAt.getTime()).toBeGreaterThanOrEqual(
      snapshot1!.obtainedAt.getTime(),
    );
    expect(snapshot2!.data).toBe('310');
  } finally {
    vi.useRealTimers();
    for (const db of connections) db.$client.close();
    // Only this test's uniquely named SQLite files.
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      rmSync(`${tempPath}${suffix}`, { force: true });
    }
  }
});
