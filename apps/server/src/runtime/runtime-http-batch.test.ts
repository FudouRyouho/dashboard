import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  createConnection,
  getAllIntegrations,
  getIntegrationById,
  getPolicyByIntegrationAndType,
  runMigrations,
  upsertIntegration,
} from '@dashboard/db';
import { integrationOutputSchema } from '@dashboard/contracts';
import type { Scheduler, TaskDefinition } from '@dashboard/tasks';
import { createTestTRPCContext } from '@dashboard/testing-utils';
import type { RegistryEntry } from '../bootstrap/integrations';
import { loadRuntimeConfig } from '../bootstrap/runtime-config';
import { dockerRouter } from '../routers/docker';
import { integrationsRouter } from '../routers/integrations';
import { policiesRouter } from '../routers/policies';
import { createTRPCRouter } from '../trpc';
import { createRuntimeManager } from './runtime-manager';

const integrationId = 'http-batch-docker';
const initialUrl = 'http://docker.test';
const updatedUrl = 'http://docker-updated.test';
const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);
const router = createTRPCRouter({
  docker: dockerRouter,
  integrations: integrationsRouter,
  policies: policiesRouter,
});
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function createDockerIntegration(
  id: string,
  url: string,
  startContainerAsync: () => Promise<void>,
): RegistryEntry['integration'] {
  return {
    publicIntegration: { id, url },
    getDashboardStatsAsync: async () => ({}) as never,
    startContainerAsync,
    stopContainerAsync: async () => {},
    restartContainerAsync: async () => {},
    removeContainerAsync: async () => {},
  } as unknown as RegistryEntry['integration'];
}

async function createRuntimeHarness(drainMs = 100) {
  const db = createConnection(':memory:');
  await runMigrations(db, migrationsFolder);
  await upsertIntegration(db, {
    id: integrationId,
    kind: 'docker',
    name: 'Docker HTTP batch fixture',
    url: initialUrl,
  });

  const dockerStartEntered = deferred<void>();
  const releaseDockerStart = deferred<void>();
  let dockerOperationFinished = false;
  const registryEntries = async () =>
    (await getAllIntegrations(db)).map((row) => ({
      row,
      integration: createDockerIntegration(row.id, row.url, async () => {
        dockerStartEntered.resolve(undefined);
        await releaseDockerStart.promise;
        dockerOperationFinished = true;
      }),
    }));
  const loadConfig = vi.fn(async () =>
    loadRuntimeConfig(db, await registryEntries()),
  );
  const initialConfig = await loadConfig();
  const scheduler = {
    prepare: vi.fn((definitions: TaskDefinition[]) => ({
      taskIds: definitions.map((definition) => definition.key.taskId),
    })),
    quiesce: vi.fn(),
    drain: vi.fn(async () => true),
    replace: vi.fn(),
    stop: vi.fn(async () => {}),
  } satisfies Scheduler;
  const manager = createRuntimeManager({
    initialConfig,
    scheduler,
    loadConfig,
    drainMs,
  });
  loadConfig.mockClear();

  const app = Fastify();
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: () => ({
        ...createTestTRPCContext({ db }),
        runtimeManager: manager,
      }),
    },
  });
  await app.ready();

  cleanups.push(async () => {
    await app.close();
    await manager.stop();
    db.$client.close();
  });

  return {
    app,
    db,
    manager,
    scheduler,
    loadConfig,
    dockerStartEntered,
    releaseDockerStart,
    get dockerOperationFinished() {
      return dockerOperationFinished;
    },
  };
}

function postBatch(
  app: Awaited<ReturnType<typeof Fastify>>,
  paths: string[],
  inputs: unknown[],
) {
  return app.inject({
    method: 'POST',
    url: `/trpc/${paths.join(',')}?batch=1`,
    headers: { 'content-type': 'application/json' },
    payload: Object.fromEntries(inputs.map((input, index) => [index, input])),
  });
}

function integrationUpdate(url: string) {
  return {
    id: integrationId,
    kind: 'docker' as const,
    name: 'Docker HTTP batch updated',
    url,
  };
}

function dockerPolicy() {
  return {
    id: 'http-batch-policy',
    integrationId,
    taskType: 'docker' as const,
    everyMs: 60_000,
    runOnStart: false,
    expectedDurationMs: 5_000,
    failureMaxAttempts: 2,
    failureCooldownMs: 3_000,
  };
}

describe('integration output over HTTP', () => {
  test('list, get and upsert responses satisfy the shared contract', async () => {
    const { app, db } = await createRuntimeHarness();
    const getInput = encodeURIComponent(JSON.stringify({ id: integrationId }));

    const list = await app.inject({ url: '/trpc/integrations.list' });
    const get = await app.inject({
      url: `/trpc/integrations.get?input=${getInput}`,
    });
    const row = await getIntegrationById(db, integrationId);
    const expected = {
      id: integrationId,
      kind: 'docker',
      name: 'Docker HTTP batch fixture',
      url: initialUrl,
      externalUrl: null,
      port: null,
      createdAt: row?.createdAt.toISOString(),
      updatedAt: row?.updatedAt.toISOString(),
    };
    expect(list.json().result.data).toEqual([expected]);
    expect(get.json().result.data).toEqual(expected);
    expect(integrationOutputSchema.parse(get.json().result.data)).toEqual(
      expected,
    );

    const upsert = await app.inject({
      method: 'POST',
      url: '/trpc/integrations.upsert',
      payload: integrationUpdate(updatedUrl),
    });
    expect(
      integrationOutputSchema.parse(upsert.json().result.data),
    ).toMatchObject({ id: integrationId, url: updatedUrl });
  });
});

describe('Fastify tRPC HTTP batch runtime leases', () => {
  test('releases the mutation lease without publishing over a live batch sibling', async () => {
    const harness = await createRuntimeHarness();
    const schedulerDrainStarted = deferred<void>();
    const releaseSchedulerDrain = deferred<boolean>();
    harness.scheduler.drain.mockImplementationOnce(async () => {
      schedulerDrainStarted.resolve(undefined);
      return releaseSchedulerDrain.promise;
    });

    try {
      const batch = postBatch(
        harness.app,
        ['docker.startAll', 'integrations.upsert'],
        [
          { integrationId, ids: ['container-1'] },
          integrationUpdate(updatedUrl),
        ],
      );
      await harness.dockerStartEntered.promise;
      await schedulerDrainStarted.promise;

      expect((await getIntegrationById(harness.db, integrationId))?.url).toBe(
        updatedUrl,
      );
      expect(harness.manager.status).toMatchObject({ pending: true });
      const blockedStatus = await harness.app.inject({
        method: 'GET',
        url: '/trpc/integrations.runtimeStatus',
      });
      expect(blockedStatus.statusCode).toBe(503);
      const blockedError = blockedStatus.json().error;
      expect(blockedError).toMatchObject({
        message: 'Runtime request admission is closed',
        data: {
          code: 'SERVICE_UNAVAILABLE',
          httpStatus: 503,
          path: 'integrations.runtimeStatus',
        },
      });
      expect(blockedError.code).toEqual(expect.any(Number));

      releaseSchedulerDrain.resolve(true);
      harness.releaseDockerStart.resolve(undefined);
      const response = await batch;
      expect(response.statusCode).toBe(200);
      const results = response.json();
      expect(results).toHaveLength(2);
      expect(results[0]).toEqual({ result: {} });
      expect(results[1].result.data).toMatchObject({
        id: integrationId,
        kind: 'docker',
        url: updatedUrl,
      });
      expect(harness.manager.status).toEqual({
        desiredRevision: 1,
        appliedRevision: 1,
        pending: false,
        lastError: null,
      });
      expect(harness.scheduler.replace).toHaveBeenCalledTimes(1);
    } finally {
      releaseSchedulerDrain.resolve(true);
      harness.releaseDockerStart.resolve(undefined);
    }
  });

  test('keeps a timed-out batch mutation pending until explicit HTTP retry', async () => {
    const drainMs = 25;
    const harness = await createRuntimeHarness(drainMs);
    const schedulerDrainStarted = deferred<void>();
    harness.scheduler.drain.mockImplementation(async () => {
      schedulerDrainStarted.resolve(undefined);
      return true;
    });

    try {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const batch = postBatch(
        harness.app,
        ['docker.startAll', 'integrations.upsert'],
        [
          { integrationId, ids: ['container-1'] },
          integrationUpdate(updatedUrl),
        ],
      );
      await harness.dockerStartEntered.promise;
      await schedulerDrainStarted.promise;
      await vi.advanceTimersByTimeAsync(drainMs);
      vi.useRealTimers();

      expect(harness.manager.status).toEqual({
        desiredRevision: 1,
        appliedRevision: 0,
        pending: true,
        lastError: 'drain_timeout',
      });
      expect((await getIntegrationById(harness.db, integrationId))?.url).toBe(
        updatedUrl,
      );

      const beforeStatus = harness.loadConfig.mock.calls.length;
      for (let i = 0; i < 2; i += 1) {
        const status = await harness.app.inject({
          method: 'GET',
          url: '/trpc/integrations.runtimeStatus',
        });
        expect(status.statusCode).toBe(200);
        expect(status.json().result.data).toMatchObject({
          desiredRevision: 1,
          appliedRevision: 0,
          pending: true,
          lastError: 'drain_timeout',
        });
      }
      expect(harness.loadConfig).toHaveBeenCalledTimes(beforeStatus);

      harness.releaseDockerStart.resolve(undefined);
      expect((await batch).statusCode).toBe(200);
      const retry = await harness.app.inject({
        method: 'POST',
        url: '/trpc/integrations.retryRuntime',
        headers: { 'content-type': 'application/json' },
      });
      expect(retry.statusCode).toBe(200);
      expect(retry.json().result.data).toMatchObject({
        desiredRevision: 2,
        appliedRevision: 2,
        pending: false,
        lastError: null,
      });
      expect(harness.loadConfig).toHaveBeenCalledTimes(beforeStatus + 1);
      expect(harness.scheduler.replace).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      harness.releaseDockerStart.resolve(undefined);
    }
  });

  test('applies a policy-only batch change while an API sibling remains leased', async () => {
    const harness = await createRuntimeHarness();
    const schedulerDrainStarted = deferred<void>();
    const releaseSchedulerDrain = deferred<boolean>();
    const schedulerReplacement = deferred<void>();
    harness.scheduler.drain.mockImplementationOnce(async () => {
      schedulerDrainStarted.resolve(undefined);
      return releaseSchedulerDrain.promise;
    });
    harness.scheduler.replace.mockImplementation(() => {
      schedulerReplacement.resolve(undefined);
    });

    try {
      const batch = postBatch(
        harness.app,
        ['docker.startAll', 'policies.upsert'],
        [{ integrationId, ids: ['container-1'] }, dockerPolicy()],
      );
      await harness.dockerStartEntered.promise;
      await schedulerDrainStarted.promise;
      expect(
        await getPolicyByIntegrationAndType(
          harness.db,
          integrationId,
          'docker',
        ),
      ).toMatchObject(dockerPolicy());

      const admittedStatus = await harness.app.inject({
        method: 'GET',
        url: '/trpc/integrations.runtimeStatus',
      });
      expect(admittedStatus.statusCode).toBe(200);
      expect(admittedStatus.json().result.data).toMatchObject({
        desiredRevision: 1,
        appliedRevision: 0,
        pending: true,
      });

      releaseSchedulerDrain.resolve(true);
      await schedulerReplacement.promise;
      expect(harness.manager.status).toMatchObject({
        desiredRevision: 1,
        appliedRevision: 1,
        pending: false,
      });
      expect(harness.dockerOperationFinished).toBe(false);

      harness.releaseDockerStart.resolve(undefined);
      const response = await batch;
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual([{ result: {} }, { result: {} }]);
      expect(harness.scheduler.replace).toHaveBeenCalledTimes(1);
    } finally {
      releaseSchedulerDrain.resolve(true);
      harness.releaseDockerStart.resolve(undefined);
    }
  });
});
