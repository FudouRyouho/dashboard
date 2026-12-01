import { afterEach, expect, test, vi } from 'vitest';
import {
  createScheduler,
  type Scheduler,
  type TaskDefinition,
} from '@dashboard/tasks';
import type { RuntimeConfig } from '../bootstrap/runtime-config';
import type { RegistryEntry } from '../bootstrap/integrations';
import { createTaskDefinitions } from '../tasks/create-task-definitions';
import { createRuntimeManager } from './runtime-manager';
import { SonarrIntegration } from '@dashboard/integrations';
import { createTRPCRouter, publicProcedure, type TRPCContext } from '../trpc';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

function config(
  options: { id?: string; url?: string; everyMs?: number } = {},
): RuntimeConfig {
  const id = options.id ?? 'one';
  const integration = {
    publicIntegration: { id },
    getCalendarEventsAsync: async () => [],
  } as unknown as RegistryEntry['integration'];
  const row: RegistryEntry['row'] = {
    id,
    kind: 'sonarr',
    name: id,
    url: options.url ?? 'http://localhost',
    port: null,
    externalUrl: null,
    apiKey: null,
    username: null,
    password: null,
    createdAt: new Date(0),
    updatedAt: new Date(),
  };
  const registry = [{ row, integration }];
  const policiesByIntegration: RuntimeConfig['policiesByIntegration'] = new Map(
    [[id, { calendar: { everyMs: options.everyMs ?? 100, runOnStart: true } }]],
  );
  return {
    registry,
    policiesByIntegration,
    taskDefinitions: createTaskDefinitions(registry, policiesByIntegration),
  };
}

function schedulerStub() {
  return {
    prepare: vi.fn((definitions: TaskDefinition[]) => ({
      taskIds: definitions.map((task) => task.key.taskId),
    })),
    quiesce: vi.fn(),
    drain: vi.fn(async () => true),
    replace: vi.fn(),
    stop: vi.fn(async () => {}),
  } satisfies Scheduler;
}

function apiCaller(
  manager: ReturnType<typeof createRuntimeManager>,
  managed = true,
) {
  const router = createTRPCRouter({
    read: publicProcedure.query(
      ({ ctx }) => ctx.integrations[0]?.publicIntegration.url,
    ),
    hold: publicProcedure.query(async ({ ctx }) => {
      apiStarted?.();
      await apiGate;
      return ctx.integrations[0]?.publicIntegration.url;
    }),
    fail: publicProcedure.query(() => {
      throw new Error('test failure');
    }),
    reconcile: publicProcedure.mutation(async ({ ctx }) => {
      ctx.releaseRuntimeLease?.();
      ctx.releaseRuntimeLease?.();
      return ctx.runtimeManager!.reconcile();
    }),
  });
  return router.createCaller({
    integrations: manager.integrations,
    runtimeManager: managed ? manager : undefined,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    store: { get: () => undefined, set: () => {} },
    runLog: {
      record: () => {},
      last: () => undefined,
      forTask: () => [],
      list: () => [],
    },
    db: {} as TRPCContext['db'],
  });
}

let apiGate: Promise<void> = Promise.resolve();
let apiStarted: (() => void) | undefined;
let apiRelease: (() => void) | undefined;

function endpointConfig(url: string, port?: number, externalUrl?: string) {
  const result = config({ url });
  const entry = result.registry[0]!;
  entry.row.port = port ?? null;
  entry.row.externalUrl = externalUrl ?? null;
  entry.integration = new SonarrIntegration({
    id: entry.row.id,
    kind: 'sonarr',
    name: entry.row.name,
    url,
    port,
    externalUrl,
    secrets: [],
  });
  result.taskDefinitions = createTaskDefinitions(
    result.registry,
    result.policiesByIntegration,
  );
  return result;
}

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  vi.useRealTimers();
  apiRelease?.();
  apiRelease = undefined;
  apiGate = Promise.resolve();
  apiStarted = undefined;
});

test('publishes desired/applied/pending status and applies a changed policy without restart', async () => {
  const initialConfig = config();
  const desired = config({ everyMs: 200 });
  const scheduler = schedulerStub();
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => desired,
  });
  expect(manager.status).toEqual({
    desiredRevision: 0,
    appliedRevision: 0,
    pending: false,
    lastError: null,
  });
  const result = await manager.reconcile();
  expect(result).toEqual({
    desiredRevision: 1,
    appliedRevision: 1,
    pending: false,
    lastError: null,
  });
  expect(scheduler.prepare).toHaveBeenCalledWith(desired.taskDefinitions);
  expect(scheduler.quiesce).toHaveBeenCalledWith(['one:calendar']);
  expect(scheduler.drain).toHaveBeenCalledWith(['one:calendar'], undefined);
  expect(scheduler.replace).toHaveBeenCalledWith(
    { taskIds: ['one:calendar'] },
    ['one:calendar'],
  );
  expect(manager.integrations).toEqual([
    initialConfig.registry[0]!.integration,
  ]);
});

test('serializes loading and application; callers see their own settled result', async () => {
  const scheduler = schedulerStub();
  const gate = deferred<boolean>();
  scheduler.drain.mockImplementationOnce(() => gate.promise);
  const loadConfig = vi
    .fn()
    .mockResolvedValueOnce(config({ everyMs: 200 }))
    .mockResolvedValueOnce(config({ everyMs: 300 }));
  const manager = createRuntimeManager({
    initialConfig: config(),
    scheduler,
    loadConfig,
  });
  const first = manager.reconcile();
  const second = manager.reconcile();
  await vi.waitFor(() => expect(scheduler.drain).toHaveBeenCalledTimes(1));
  expect(loadConfig).toHaveBeenCalledTimes(1);
  expect(manager.status).toEqual({
    desiredRevision: 1,
    appliedRevision: 0,
    pending: true,
    lastError: null,
  });
  gate.resolve(true);
  expect((await first).appliedRevision).toBe(1);
  expect((await second).appliedRevision).toBe(2);
  expect(loadConfig).toHaveBeenCalledTimes(2);
  expect(scheduler.replace).toHaveBeenCalledTimes(2);
});

test('drain timeout retains applied integrations and pending state; explicit retry drains again', async () => {
  const initialConfig = config();
  const desired = config({ url: 'http://changed' });
  const scheduler = schedulerStub();
  scheduler.drain.mockResolvedValueOnce(false);
  const loadConfig = vi.fn(async () => desired);
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
    drainMs: 7,
  });
  expect(await manager.reconcile()).toEqual({
    desiredRevision: 1,
    appliedRevision: 0,
    pending: true,
    lastError: 'drain_timeout',
  });
  expect(scheduler.replace).not.toHaveBeenCalled();
  expect(manager.integrations).toEqual([
    initialConfig.registry[0]!.integration,
  ]);
  await new Promise((resolve) => setTimeout(resolve, 15));
  expect(loadConfig).toHaveBeenCalledTimes(1);
  expect((await manager.reconcile()).pending).toBe(false);
  expect(scheduler.drain.mock.calls).toEqual([
    [['one:calendar'], 7],
    [['one:calendar'], 7],
  ]);
  expect(scheduler.replace).toHaveBeenCalledTimes(1);
  expect(manager.integrations).toEqual([desired.registry[0]!.integration]);
});

test('load and preparation failures remain pending without retiring or publishing anything', async () => {
  const initialConfig = config();
  const scheduler = schedulerStub();
  const loadConfig = vi
    .fn()
    .mockRejectedValueOnce(new Error('private connection details'))
    .mockResolvedValue(config({ everyMs: 200 }));
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
  });
  expect((await manager.reconcile()).lastError).toBe('load_failed');
  expect(manager.status.pending).toBe(true);
  expect(manager.status.appliedRevision).toBe(0);
  scheduler.prepare.mockImplementationOnce(() => {
    throw new Error('private');
  });
  expect((await manager.reconcile()).lastError).toBe('prepare_failed');
  expect(scheduler.quiesce).not.toHaveBeenCalled();
  expect(scheduler.replace).not.toHaveBeenCalled();
  expect(manager.integrations).toEqual([
    initialConfig.registry[0]!.integration,
  ]);
  expect(await manager.reconcile()).toEqual({
    desiredRevision: 3,
    appliedRevision: 3,
    pending: false,
    lastError: null,
  });
});

test('replacement failure does not poison the queue; retry drains even when desired reverts', async () => {
  const initialConfig = config();
  const scheduler = schedulerStub();
  scheduler.replace.mockImplementationOnce(() => {
    throw new Error('private');
  });
  const loadConfig = vi
    .fn()
    .mockResolvedValueOnce(config({ everyMs: 200 }))
    .mockResolvedValue(config());
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
  });
  expect(await manager.reconcile()).toEqual({
    desiredRevision: 1,
    appliedRevision: 0,
    pending: true,
    lastError: 'apply_failed',
  });
  expect(manager.integrations).toEqual([
    initialConfig.registry[0]!.integration,
  ]);
  expect((await manager.reconcile()).pending).toBe(false);
  expect(scheduler.drain).toHaveBeenCalledTimes(2);
  expect(scheduler.prepare.mock.calls[1]![0]).toHaveLength(1);
  expect(scheduler.replace).toHaveBeenCalledTimes(2);
});

test('unchanged effective configuration ignores timestamps and rebuilt closures', async () => {
  const initialConfig = config();
  const scheduler = schedulerStub();
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => config(),
  });
  expect((await manager.reconcile()).pending).toBe(false);
  expect(scheduler.prepare).not.toHaveBeenCalled();
  expect(scheduler.quiesce).not.toHaveBeenCalled();
  expect(scheduler.drain).not.toHaveBeenCalled();
  expect(scheduler.replace).not.toHaveBeenCalled();
  expect(manager.integrations).toEqual([
    initialConfig.registry[0]!.integration,
  ]);
  const snapshot = manager.status;
  snapshot.pending = true;
  expect(manager.status.pending).toBe(false);
});

test('addition and removal operate only on affected tasks and publish the active registry', async () => {
  const initialConfig = config();
  const second = config({ id: 'two' });
  const desired: RuntimeConfig = {
    registry: [...initialConfig.registry, ...second.registry],
    policiesByIntegration: new Map([
      ...initialConfig.policiesByIntegration,
      ...second.policiesByIntegration,
    ]),
    taskDefinitions: [
      ...initialConfig.taskDefinitions,
      ...second.taskDefinitions,
    ],
  };
  const scheduler = schedulerStub();
  const loadConfig = vi
    .fn()
    .mockResolvedValueOnce(desired)
    .mockResolvedValueOnce(second);
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
  });
  await manager.reconcile();
  expect(scheduler.prepare.mock.calls[0]![0]).toEqual(second.taskDefinitions);
  expect(scheduler.quiesce).toHaveBeenNthCalledWith(1, []);
  expect(manager.integrations).toHaveLength(2);
  await manager.reconcile();
  expect(scheduler.prepare.mock.calls[1]![0]).toEqual([]);
  expect(scheduler.quiesce).toHaveBeenNthCalledWith(2, ['one:calendar']);
  expect(scheduler.replace).toHaveBeenLastCalledWith({ taskIds: [] }, [
    'one:calendar',
  ]);
  expect(manager.integrations).toEqual([second.registry[0]!.integration]);
});

test('shutdown serializes behind reconciliation and rejects later requests', async () => {
  const scheduler = schedulerStub();
  const gate = deferred<RuntimeConfig>();
  const loadConfig = vi.fn(() => gate.promise);
  const manager = createRuntimeManager({
    initialConfig: config(),
    scheduler,
    loadConfig,
  });
  const reconciliation = manager.reconcile();
  const stopping = manager.stop();
  await expect(manager.reconcile()).rejects.toThrow(
    'Runtime manager is stopping',
  );
  expect(scheduler.stop).not.toHaveBeenCalled();
  gate.resolve(config({ everyMs: 200 }));
  await reconciliation;
  await stopping;
  await manager.stop();
  expect(scheduler.stop).toHaveBeenCalledTimes(1);
  expect(loadConfig).toHaveBeenCalledTimes(1);
});

test('equivalent URL preserves real scheduler runOnStart, interval phase and cooldown, including a static task', async () => {
  vi.useFakeTimers();
  let runs = 0;
  let staticRuns = 0;
  const initialConfig = config();
  initialConfig.taskDefinitions[0] = {
    ...initialConfig.taskDefinitions[0]!,
    everyMs: 10,
    failurePolicy: { maxAttempts: 1, cooldownMs: 100 },
    run: async () => {
      runs++;
      throw new Error('cooldown');
    },
  };
  const staticTask: TaskDefinition = {
    ...initialConfig.taskDefinitions[0],
    key: { taskId: 'purge' },
    everyMs: 50,
    runOnStart: false,
    run: async () => ++staticRuns,
  };
  const scheduler = createScheduler(
    [...initialConfig.taskDefinitions, staticTask],
    {
      store: { get: () => undefined, set: () => {} },
      runLog: {
        record: () => {},
        last: () => undefined,
        forTask: () => [],
        list: () => [],
      },
      classify: () => ({ cause: 'test' }),
      now: () => new Date(),
      concurrency: 2,
    },
  );
  const added = config({ id: 'two' });
  const desired: RuntimeConfig = {
    registry: [
      ...config({ url: 'HTTP://LOCALHOST:80/path' }).registry,
      ...added.registry,
    ],
    policiesByIntegration: new Map([
      ...initialConfig.policiesByIntegration,
      ...added.policiesByIntegration,
    ]),
    taskDefinitions: [
      { ...initialConfig.taskDefinitions[0]!, run: async () => 999 },
      ...added.taskDefinitions,
    ],
  };
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => desired,
  });
  stops.push(() => manager.stop());
  await vi.advanceTimersByTimeAsync(25);
  expect(runs).toBe(1);
  await manager.reconcile();
  await vi.advanceTimersByTimeAsync(25);
  expect(staticRuns).toBe(1);
  expect(runs).toBe(1);
  await vi.advanceTimersByTimeAsync(49);
  expect(runs).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(runs).toBe(2);
});

test.each([
  {
    url: 'HTTP://LOCALHOST:80/path?ignored=yes#part',
    port: undefined,
    externalUrl: undefined,
    nextUrl: 'http://localhost/',
    nextPort: undefined,
    nextExternalUrl: undefined,
  },
  {
    url: 'http://localhost:123/path',
    port: 8989,
    externalUrl: 'http://public/service/',
    nextUrl: 'http://localhost:8989',
    nextPort: undefined,
    nextExternalUrl: 'http://public/service',
  },
])(
  'equivalent normalized endpoints preserve task handles and integration identity ($url)',
  async ({ url, port, externalUrl, nextUrl, nextPort, nextExternalUrl }) => {
    const initialConfig = endpointConfig(url, port, externalUrl);
    const desired = endpointConfig(nextUrl, nextPort, nextExternalUrl);
    const scheduler = schedulerStub();
    const manager = createRuntimeManager({
      initialConfig,
      scheduler,
      loadConfig: async () => desired,
    });
    expect((await manager.reconcile()).pending).toBe(false);
    expect(scheduler.prepare).not.toHaveBeenCalled();
    expect(scheduler.quiesce).not.toHaveBeenCalled();
    expect(scheduler.drain).not.toHaveBeenCalled();
    expect(scheduler.replace).not.toHaveBeenCalled();
    expect(manager.integrations[0]).toBe(
      initialConfig.registry[0]!.integration,
    );
  },
);

test('no-op reconciliation leaves API admission open while loading configuration', async () => {
  const initialConfig = endpointConfig('http://old');
  const load = deferred<RuntimeConfig>();
  const loadStarted = deferred<void>();
  const manager = createRuntimeManager({
    initialConfig,
    scheduler: schedulerStub(),
    loadConfig: async () => {
      loadStarted.resolve();
      return load.promise;
    },
  });
  const caller = apiCaller(manager);
  const applying = manager.reconcile();

  await loadStarted.promise;
  await expect(caller.read()).resolves.toBe('http://old');
  load.resolve(initialConfig);
  expect((await applying).pending).toBe(false);
});

test('policy-only reconciliation leaves API requests running while task jobs drain', async () => {
  const initialConfig = endpointConfig('http://old');
  const desired = endpointConfig('http://old');
  desired.taskDefinitions[0] = {
    ...desired.taskDefinitions[0]!,
    everyMs: desired.taskDefinitions[0]!.everyMs + 1,
  };
  const scheduler = schedulerStub();
  const taskDrain = deferred<boolean>();
  scheduler.drain.mockImplementationOnce(() => taskDrain.promise);
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => desired,
  });
  const caller = apiCaller(manager);
  const requestGate = deferred<void>();
  const requestStarted = deferred<void>();
  apiGate = requestGate.promise;
  apiRelease = () => requestGate.resolve();
  apiStarted = () => requestStarted.resolve();
  const held = caller.hold();
  await requestStarted.promise;
  const applying = manager.reconcile();

  try {
    await vi.waitFor(() => expect(scheduler.drain).toHaveBeenCalledTimes(1));
    await expect(caller.read()).resolves.toBe('http://old');
    taskDrain.resolve(true);
    const result = await Promise.race([
      applying.then(() => 'settled'),
      new Promise<'waiting'>((resolve) =>
        setTimeout(() => resolve('waiting'), 100),
      ),
    ]);
    expect(result).toBe('settled');
    expect(manager.integrations[0]).toBe(
      initialConfig.registry[0]!.integration,
    );
  } finally {
    requestGate.resolve();
    taskDrain.resolve(true);
    await Promise.allSettled([held, applying]);
  }
});

test('API leases close admission until both sibling requests and task jobs drain', async () => {
  const initialConfig = endpointConfig('http://old');
  const desired = endpointConfig('http://new');
  const scheduler = schedulerStub();
  const taskDrain = deferred<boolean>();
  scheduler.drain.mockImplementationOnce(() => taskDrain.promise);
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => desired,
    drainMs: 1000,
  });
  const caller = apiCaller(manager);
  const firstGate = deferred<void>();
  const secondGate = deferred<void>();
  const firstStarted = deferred<void>();
  const secondStarted = deferred<void>();

  apiGate = firstGate.promise;
  apiStarted = () => firstStarted.resolve();
  const first = caller.hold();
  await firstStarted.promise;

  apiGate = secondGate.promise;
  apiStarted = () => secondStarted.resolve();
  const second = caller.hold();
  await secondStarted.promise;

  const applying = manager.reconcile();
  try {
    await vi.waitFor(() => expect(scheduler.drain).toHaveBeenCalledTimes(1));
    await expect(caller.read()).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });

    firstGate.resolve();
    expect(await first).toBe('http://old');
    expect(scheduler.replace).not.toHaveBeenCalled();

    secondGate.resolve();
    expect(await second).toBe('http://old');
    expect(scheduler.replace).not.toHaveBeenCalled();
    expect(manager.integrations[0]).toBe(
      initialConfig.registry[0]!.integration,
    );

    taskDrain.resolve(true);
    expect((await applying).pending).toBe(false);
    expect(scheduler.replace).toHaveBeenCalledTimes(1);
    expect(await caller.read()).toBe('http://new');
  } finally {
    firstGate.resolve();
    secondGate.resolve();
    taskDrain.resolve(true);
    await Promise.allSettled([first, second, applying]);
  }
});

test('API leases close admission and prevent task replacement/publication until all handlers settle', async () => {
  const initialConfig = endpointConfig('http://old');
  const desired = endpointConfig('http://new');
  const scheduler = schedulerStub();
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => desired,
    drainMs: 1000,
  });
  const caller = apiCaller(manager);
  const gate = deferred<void>();
  const started = deferred<void>();
  apiGate = gate.promise;
  apiRelease = () => gate.resolve();
  apiStarted = () => started.resolve();
  const held = caller.hold();
  await started.promise;
  const applying = manager.reconcile();
  await vi.waitFor(() => expect(scheduler.drain).toHaveBeenCalledTimes(1));
  await expect(caller.read()).rejects.toMatchObject({
    code: 'SERVICE_UNAVAILABLE',
  });
  expect(scheduler.replace).not.toHaveBeenCalled();
  expect(manager.integrations[0]).toBe(initialConfig.registry[0]!.integration);
  gate.resolve();
  expect(await held).toBe('http://old');
  expect((await applying).pending).toBe(false);
  expect(await caller.read()).toBe('http://new');
});

test('API timeout retains old snapshot, reopens admission, and explicit retry waits for the original lease', async () => {
  const initialConfig = endpointConfig('http://old');
  const desired = endpointConfig('http://new');
  const scheduler = schedulerStub();
  const loadConfig = vi.fn(async () => desired);
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
    drainMs: 10,
  });
  const caller = apiCaller(manager);
  const gate = deferred<void>();
  const started = deferred<void>();
  apiGate = gate.promise;
  apiRelease = () => gate.resolve();
  apiStarted = () => started.resolve();
  const held = caller.hold();
  await started.promise;
  expect(await manager.reconcile()).toEqual({
    desiredRevision: 1,
    appliedRevision: 0,
    pending: true,
    lastError: 'drain_timeout',
  });
  expect(scheduler.replace).not.toHaveBeenCalled();
  expect(await caller.read()).toBe('http://old');
  expect((await manager.reconcile()).lastError).toBe('drain_timeout');
  expect(scheduler.drain).toHaveBeenCalledTimes(2);
  expect(scheduler.replace).not.toHaveBeenCalled();
  gate.resolve();
  expect(await held).toBe('http://old');
  expect(loadConfig).toHaveBeenCalledTimes(2);
  expect((await manager.reconcile()).pending).toBe(false);
  expect(scheduler.drain).toHaveBeenCalledTimes(3);
  expect(await caller.read()).toBe('http://new');
});

test('a mutation can release its own lease idempotently without releasing a sibling request', async () => {
  const scheduler = schedulerStub();
  const manager = createRuntimeManager({
    initialConfig: endpointConfig('http://old'),
    scheduler,
    loadConfig: async () => endpointConfig('http://new'),
    drainMs: 10,
  });
  const caller = apiCaller(manager);
  const gate = deferred<void>();
  const started = deferred<void>();
  apiGate = gate.promise;
  apiRelease = () => gate.resolve();
  apiStarted = () => started.resolve();
  const held = caller.hold();
  await started.promise;
  expect((await caller.reconcile()).lastError).toBe('drain_timeout');
  expect(scheduler.replace).not.toHaveBeenCalled();
  gate.resolve();
  await held;
  expect((await caller.reconcile()).pending).toBe(false);
  expect(await caller.read()).toBe('http://new');
});

test('failed API handlers release leases, and admission reopens after failed loads/preparation/replacement', async () => {
  const scheduler = schedulerStub();
  const loadConfig = vi
    .fn()
    .mockRejectedValueOnce(new Error('load'))
    .mockResolvedValue(endpointConfig('http://new'));
  const manager = createRuntimeManager({
    initialConfig: endpointConfig('http://old'),
    scheduler,
    loadConfig,
    drainMs: 10,
  });
  const caller = apiCaller(manager);
  await expect(caller.fail()).rejects.toThrow('test failure');
  expect((await manager.reconcile()).lastError).toBe('load_failed');
  expect(await caller.read()).toBe('http://old');
  scheduler.prepare.mockImplementationOnce(() => {
    throw new Error('prepare');
  });
  expect((await manager.reconcile()).lastError).toBe('prepare_failed');
  expect(await caller.read()).toBe('http://old');
  scheduler.replace.mockImplementationOnce(() => {
    throw new Error('replace');
  });
  expect((await manager.reconcile()).lastError).toBe('apply_failed');
  expect(await caller.read()).toBe('http://old');
  expect((await manager.reconcile()).pending).toBe(false);
  expect(await caller.read()).toBe('http://new');
});

test('isolated router callers without a runtime manager retain their supplied integrations', async () => {
  const manager = createRuntimeManager({
    initialConfig: endpointConfig('http://old'),
    scheduler: schedulerStub(),
    loadConfig: async () => endpointConfig('http://new'),
  });
  const caller = apiCaller(manager, false);
  expect(await caller.read()).toBe('http://old');
});

test('integrations with no scheduled tasks still drain API leases before publication', async () => {
  const withoutTasks = (url: string) => {
    const result = endpointConfig(url);
    result.registry[0]!.integration = {
      publicIntegration: result.registry[0]!.integration.publicIntegration,
    } as RegistryEntry['integration'];
    result.policiesByIntegration.clear();
    result.taskDefinitions = [];
    return result;
  };
  const scheduler = schedulerStub();
  const manager = createRuntimeManager({
    initialConfig: withoutTasks('http://old'),
    scheduler,
    loadConfig: async () => withoutTasks('http://new'),
    drainMs: 10,
  });
  const lease = manager.acquireRequest()!;
  expect((await manager.reconcile()).lastError).toBe('drain_timeout');
  expect(manager.integrations[0]!.publicIntegration.url).toBe('http://old');
  lease.release();
  lease.release();
  expect((await manager.reconcile()).pending).toBe(false);
  expect(manager.integrations[0]!.publicIntegration.url).toBe('http://new');
  expect(scheduler.prepare).not.toHaveBeenCalled();
  expect(scheduler.replace).not.toHaveBeenCalled();
});

test('real abort-ignoring execution prevents replacement until an explicit post-settlement retry', async () => {
  const initialConfig = config();
  const release = deferred<number>();
  const started = deferred<void>();
  let replacementRuns = 0;
  let publications = 0;
  initialConfig.taskDefinitions[0]!.run = async () => {
    started.resolve();
    return release.promise;
  };
  const desired = config({ everyMs: 200 });
  desired.taskDefinitions[0]!.run = async () => ++replacementRuns;
  const scheduler = createScheduler(initialConfig.taskDefinitions, {
    store: {
      get: () => undefined,
      set: () => {
        publications++;
      },
    },
    runLog: {
      record: () => {},
      last: () => undefined,
      forTask: () => [],
      list: () => [],
    },
    classify: () => ({ cause: 'test' }),
    now: () => new Date(),
    concurrency: 1,
  });
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig: async () => desired,
    drainMs: 5,
  });
  stops.push(() => manager.stop());
  await started.promise;
  expect((await manager.reconcile()).lastError).toBe('drain_timeout');
  expect(replacementRuns).toBe(0);
  release.resolve(1);
  expect((await manager.reconcile()).pending).toBe(false);
  await vi.waitFor(() => expect(replacementRuns).toBe(1));
  expect(publications).toBe(1);
});
