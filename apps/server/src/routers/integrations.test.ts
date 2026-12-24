import { fileURLToPath } from 'node:url';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createConnection,
  getAllIntegrations,
  runMigrations,
} from '@dashboard/db';
import type { Scheduler, TaskDefinition } from '@dashboard/tasks';
import { createIntegrationRegistry } from '../bootstrap/integrations';
import { loadRuntimeConfig } from '../bootstrap/runtime-config';
import { createRuntimeManager } from '../runtime/runtime-manager';
import { integrationsRouter } from './integrations';
import { createTestTRPCContext } from '@dashboard/testing-utils';
let selectCallCount = 0;
function createMockDb() {
  const baseChain = {
    from: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    // Make it thenable (like drizzle query builder)
    then: vi.fn().mockImplementation((onFulfilled) => {
      if (selectCallCount === 1) {
        return onFulfilled([]);
      }
      return onFulfilled([
        {
          id: 'test-id',
          kind: 'sonarr',
          name: 'Test',
          url: 'http://localhost',
          apiKey: null,
          username: null,
          password: null,
          port: null,
          externalUrl: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);
    }),
    get: vi.fn().mockResolvedValue(undefined),
    run: vi.fn().mockResolvedValue({ changes: 1 }),
  };
  return {
    select: vi.fn(() => {
      selectCallCount++;
      return baseChain;
    }),
    insert: vi.fn(() => ({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([
          {
            id: 'test-id',
            kind: 'sonarr',
            name: 'Test',
            url: 'http://localhost',
            apiKey: null,
            username: null,
            password: null,
            port: null,
            externalUrl: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      }),
    })),
    update: vi.fn(() => ({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          run: vi.fn().mockResolvedValue({ changes: 1 }),
        }),
      }),
    })),
    delete: vi.fn(() => ({
      where: vi.fn().mockReturnValue({
        run: vi.fn().mockResolvedValue({ changes: 1 }),
      }),
    })),
  };
}

function createMockCtx(integrations: any[]) {
  return createTestTRPCContext({
    integrations,
    db: createMockDb() as any,
  });
}

const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
});

async function runtimeCaller() {
  const db = createConnection(':memory:');
  await runMigrations(db, migrationsFolder);
  const scheduler = {
    prepare: vi.fn((definitions: TaskDefinition[]) => ({
      taskIds: definitions.map((task) => task.key.taskId),
    })),
    quiesce: vi.fn(),
    drain: vi.fn(async () => true),
    replace: vi.fn(),
    stop: vi.fn(async () => {}),
  } satisfies Scheduler;
  const loadConfig = vi.fn(async () =>
    loadRuntimeConfig(db, await createIntegrationRegistry(db)),
  );
  const manager = createRuntimeManager({
    initialConfig: await loadConfig(),
    scheduler,
    loadConfig,
    drainMs: 10,
  });
  loadConfig.mockClear();
  const ctx = createTestTRPCContext({ db });
  const isolated = integrationsRouter.createCaller(ctx);
  const caller = integrationsRouter.createCaller({
    ...ctx,
    runtimeManager: manager,
  });
  cleanups.push(async () => {
    await manager.stop();
    db.$client.close();
  });
  return { db, manager, scheduler, loadConfig, caller, isolated };
}

const sonarrInput = {
  id: 'hot-sonarr',
  kind: 'sonarr' as const,
  name: 'Hot Sonarr',
  url: 'http://sonarr.test',
  apiKey: 'fixture-api-key',
};

// These tests use the public router and persisted queries, not manager internals.
describe('integration runtime hot-apply', () => {
  test('identical persisted upsert preserves the installed integration and task handles', async () => {
    const { caller, manager, scheduler, loadConfig } = await runtimeCaller();
    const first = await caller.upsert(sonarrInput);
    const installedIntegration = manager.integrations[0];

    scheduler.prepare.mockClear();
    scheduler.quiesce.mockClear();
    scheduler.drain.mockClear();
    scheduler.replace.mockClear();
    loadConfig.mockClear();

    const repeated = await caller.upsert(sonarrInput);

    expect(repeated).toMatchObject({
      id: first.id,
      kind: first.kind,
      name: first.name,
      url: first.url,
      port: first.port,
      externalUrl: first.externalUrl,
    });
    expect(repeated.updatedAt).toEqual(expect.any(String));
    expect(repeated).not.toHaveProperty('apiKey');
    expect(manager.integrations[0]).toBe(installedIntegration);
    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect(scheduler.prepare).not.toHaveBeenCalled();
    expect(scheduler.quiesce).not.toHaveBeenCalled();
    expect(scheduler.drain).not.toHaveBeenCalled();
    expect(scheduler.replace).not.toHaveBeenCalled();
    expect(manager.status.pending).toBe(false);
  });

  test('unexpected reconcile rejection propagates without undoing the DB write', async () => {
    const { caller, isolated, manager } = await runtimeCaller();
    vi.spyOn(manager, 'reconcile').mockRejectedValueOnce(
      new Error('unexpected reconciliation failure'),
    );

    await expect(caller.upsert(sonarrInput)).rejects.toThrow(
      'unexpected reconciliation failure',
    );
    expect(await isolated.get({ id: sonarrInput.id })).not.toBeNull();
  });

  test.each(['create', 'update', 'delete'] as const)(
    '%s applies persisted configuration before returning, preserving mutation outputs',
    async (operation) => {
      const { caller, isolated, manager, db, loadConfig } =
        await runtimeCaller();
      if (operation !== 'create') {
        await isolated.upsert(sonarrInput);
        await manager.reconcile();
        loadConfig.mockClear();
      }
      const input = { ...sonarrInput, url: 'http://changed.test' };
      const result =
        operation === 'delete'
          ? await caller.delete({ id: input.id })
          : await caller.upsert(input);
      const persisted = await isolated.get({ id: input.id });
      if (operation === 'delete') {
        expect(result).toBeUndefined();
        expect(persisted).toBeNull();
        expect(manager.integrations).toEqual([]);
      } else {
        expect(result).toEqual(persisted);
        expect(result).toEqual({
          id: input.id,
          kind: 'sonarr',
          name: input.name,
          url: input.url,
          port: 8989,
          externalUrl: null,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        });
        expect(manager.integrations[0]?.publicIntegration.id).toBe(input.id);
        expect(manager.integrations[0]?.publicIntegration.url).toContain(
          'changed.test',
        );
        expect((await getAllIntegrations(db))[0]?.apiKey).toBe(input.apiKey);
      }
      expect(loadConfig).toHaveBeenCalledTimes(1);
      expect(manager.status.pending).toBe(false);
    },
  );

  test('pending status is safe, reads do not retry, and explicit retry applies persisted state', async () => {
    const { caller, isolated, manager, scheduler, loadConfig } =
      await runtimeCaller();
    scheduler.drain.mockResolvedValueOnce(false);
    const result = await caller.upsert(sonarrInput);
    expect(result).toEqual(await isolated.get({ id: sonarrInput.id }));
    expect(await caller.runtimeStatus()).toEqual({
      desiredRevision: 1,
      appliedRevision: 0,
      pending: true,
      lastError: 'drain_timeout',
    });
    expect(manager.integrations).toEqual([]);
    expect(await caller.runtimeStatus()).toEqual(manager.status);
    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect(await caller.retryRuntime()).toEqual({
      desiredRevision: 2,
      appliedRevision: 2,
      pending: false,
      lastError: null,
    });
    expect(manager.integrations[0]?.publicIntegration.id).toBe(sonarrInput.id);
    expect(loadConfig).toHaveBeenCalledTimes(2);
  });

  test('provider/config errors expose only the safe pending code', async () => {
    const { caller, loadConfig } = await runtimeCaller();
    loadConfig.mockRejectedValueOnce(
      new Error('fixture-api-key private endpoint'),
    );
    expect(await caller.upsert(sonarrInput)).not.toHaveProperty('apiKey');
    expect(await caller.runtimeStatus()).toEqual({
      desiredRevision: 1,
      appliedRevision: 0,
      pending: true,
      lastError: 'load_failed',
    });
    expect((await caller.retryRuntime()).pending).toBe(false);
  });

  test.each(['upsert', 'delete', 'retry'] as const)(
    '%s releases only its own lease; sibling requests prevent publication until retry',
    async (operation) => {
      const { caller, isolated, manager, scheduler } = await runtimeCaller();
      if (operation === 'delete') {
        await isolated.upsert(sonarrInput);
        await manager.reconcile();
      } else if (operation === 'retry') {
        await isolated.upsert(sonarrInput);
      }
      const sibling = manager.acquireRequest()!;
      try {
        if (operation === 'upsert') await caller.upsert(sonarrInput);
        else if (operation === 'delete')
          await caller.delete({ id: sonarrInput.id });
        else await caller.retryRuntime();
        expect(await caller.runtimeStatus()).toMatchObject({
          pending: true,
          lastError: 'drain_timeout',
        });
        expect(scheduler.replace).toHaveBeenCalledTimes(
          operation === 'delete' ? 1 : 0,
        );
      } finally {
        sibling.release();
      }
      expect((await caller.retryRuntime()).pending).toBe(false);
      expect(manager.integrations).toHaveLength(operation === 'delete' ? 0 : 1);
    },
  );

  test.each(['create', 'update', 'delete'] as const)(
    '%s DB failure does not reconcile or change persisted data/status',
    async (operation) => {
      const { caller, isolated, manager, db, loadConfig } =
        await runtimeCaller();
      if (operation !== 'create') await isolated.upsert(sonarrInput);
      const before = await isolated.list();
      const status = manager.status;
      const method = operation === 'create' ? 'insert' : operation;
      vi.spyOn(db, method).mockImplementationOnce(() => {
        throw new Error('database write failed');
      });
      const mutation =
        operation === 'delete'
          ? caller.delete({ id: sonarrInput.id })
          : caller.upsert({ ...sonarrInput, name: 'Changed' });
      await expect(mutation).rejects.toThrow('database write failed');
      expect(await isolated.list()).toEqual(before);
      expect(manager.status).toEqual(status);
      expect(loadConfig).not.toHaveBeenCalled();
    },
  );

  test.each(['upsert', 'delete'] as const)(
    '%s preserves a successful write/output if shutdown prevents reconciliation; startup reloads it',
    async (operation) => {
      const { caller, isolated, manager, db } = await runtimeCaller();
      if (operation === 'delete') await isolated.upsert(sonarrInput);
      const reconcile = manager.reconcile.bind(manager);
      vi.spyOn(manager, 'reconcile').mockImplementationOnce(async () => {
        await manager.stop();
        return reconcile();
      });
      if (operation === 'upsert') {
        expect(await caller.upsert(sonarrInput)).toEqual(
          await isolated.get({ id: sonarrInput.id }),
        );
      } else {
        await expect(
          caller.delete({ id: sonarrInput.id }),
        ).resolves.toBeUndefined();
        expect(await isolated.get({ id: sonarrInput.id })).toBeNull();
      }
      expect(manager.reconcile).toHaveBeenCalledTimes(1);
      const restarted = await loadRuntimeConfig(
        db,
        await createIntegrationRegistry(db),
      );
      expect(restarted.registry.map(({ row }) => row.id)).toEqual(
        operation === 'upsert' ? [sonarrInput.id] : [],
      );
    },
  );

  test('isolated callers retain create/update/delete and credential redaction without a manager', async () => {
    const { isolated, loadConfig } = await runtimeCaller();
    const created = await isolated.upsert(sonarrInput);
    expect(created).toEqual(await isolated.get({ id: sonarrInput.id }));
    expect(created).not.toHaveProperty('apiKey');
    const updated = await isolated.upsert({ ...sonarrInput, name: 'Updated' });
    expect(updated.name).toBe('Updated');
    expect(await isolated.list()).toEqual([updated]);
    await expect(
      isolated.delete({ id: sonarrInput.id }),
    ).resolves.toBeUndefined();
    expect(await isolated.list()).toEqual([]);
    expect(loadConfig).not.toHaveBeenCalled();
  });

  test.each(['runtimeStatus', 'retryRuntime'] as const)(
    '%s fails safely when no manager is available',
    async (route) => {
      const { isolated } = await runtimeCaller();
      await expect(isolated[route]()).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Runtime manager is unavailable',
      });
    },
  );

  test('explicit retry rejection is sanitized and leaves saved state intact', async () => {
    const { caller, isolated, manager } = await runtimeCaller();
    await isolated.upsert(sonarrInput);
    vi.spyOn(manager, 'reconcile').mockRejectedValueOnce(
      new Error('fixture-api-key'),
    );
    await expect(caller.retryRuntime()).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Runtime reconciliation is unavailable',
    });
    expect(await isolated.get({ id: sonarrInput.id })).not.toBeNull();
  });
});

describe('integrationsRouter', () => {
  beforeEach(() => {
    selectCallCount = 0;
  });

  describe('list', () => {
    test('returns empty array when no integrations', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      const result = await caller.list();
      expect(Array.isArray(result)).toBe(true);
    });
  });

  describe('get', () => {
    test('returns null when integration not found', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      const result = await caller.get({ id: 'test-id' });
      expect(result).toBeNull();
    });
  });

  describe('upsert', () => {
    test('accepts sonarr integration', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      const result = await caller.upsert({
        id: 'sonarr-1',
        kind: 'sonarr' as const,
        name: 'Sonarr',
        url: 'http://localhost:8989',
        apiKey: 'test-key',
      });
      expect(result).toBeDefined();
    });

    test('accepts qbittorrent with username/password', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      const result = await caller.upsert({
        id: 'qbittorrent-1',
        kind: 'qbittorrent' as const,
        name: 'qBittorrent',
        url: 'http://localhost:8080',
        username: 'admin',
        password: 'secret',
      } as any);
      expect(result).toBeDefined();
    });

    test('rejects qbittorrent with apiKey', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'qbittorrent-1',
          kind: 'qbittorrent' as const,
          name: 'qBittorrent',
          url: 'http://localhost:8080',
          apiKey: 'invalid-key',
        } as any),
      ).rejects.toThrow();
    });

    test('rejects sonarr without apiKey', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'sonarr-1',
          kind: 'sonarr' as const,
          name: 'Sonarr',
          url: 'http://localhost:8989',
        } as any),
      ).rejects.toThrow();
    });

    test('rejects radarr without apiKey', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'radarr-1',
          kind: 'radarr' as const,
          name: 'Radarr',
          url: 'http://localhost:7878',
        } as any),
      ).rejects.toThrow();
    });

    test('rejects jellyfin without apiKey', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'jellyfin-1',
          kind: 'jellyfin' as const,
          name: 'Jellyfin',
          url: 'http://localhost:8096',
        } as any),
      ).rejects.toThrow();
    });

    test('accepts docker without secrets', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      const result = await caller.upsert({
        id: 'docker-1',
        kind: 'docker' as const,
        name: 'Docker',
        url: 'http://localhost:2375',
      } as any);
      expect(result).toBeDefined();
    });

    test('accepts prometheus without secrets', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      const result = await caller.upsert({
        id: 'prometheus-1',
        kind: 'prometheus' as const,
        name: 'Prometheus',
        url: 'http://localhost:9090',
      } as any);
      expect(result).toBeDefined();
    });

    test('rejects docker with apiKey', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'docker-1',
          kind: 'docker' as const,
          name: 'Docker',
          url: 'http://localhost:2375',
          apiKey: 'invalid',
        } as any),
      ).rejects.toThrow();
    });

    test('rejects prometheus with apiKey', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'prometheus-1',
          kind: 'prometheus' as const,
          name: 'Prometheus',
          url: 'http://localhost:9090',
          apiKey: 'invalid',
        } as any),
      ).rejects.toThrow();
    });
  });

  describe('delete', () => {
    test('deletes integration by id', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(caller.delete({ id: 'test-id' })).resolves.toBeUndefined();
    });
  });

  describe('Edge cases (QA validation)', () => {
    test('rejects docker upsert with username field (strict schema)', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'docker-1',
          kind: 'docker' as const,
          name: 'Docker',
          url: 'http://localhost:2375',
          username: 'invalid-field',
        } as any),
      ).rejects.toThrow();
    });

    test('rejects prometheus upsert with password field (strict schema)', async () => {
      const ctx = createMockCtx([]);
      const caller = integrationsRouter.createCaller(ctx);
      await expect(
        caller.upsert({
          id: 'prometheus-1',
          kind: 'prometheus' as const,
          name: 'Prometheus',
          url: 'http://localhost:9090',
          password: 'invalid-field',
        } as any),
      ).rejects.toThrow();
    });
  });
});
