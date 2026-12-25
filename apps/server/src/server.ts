import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  fastifyTRPCPlugin,
  type CreateFastifyContextOptions,
  type FastifyTRPCPluginOptions,
} from '@trpc/server/adapters/fastify';
import { appRouter, type AppRouter } from './index';
import type { TRPCContext } from './trpc';
import { createIntegrationRegistry } from './bootstrap/integrations';
import { createDatabase } from './bootstrap/db';
import type { Config } from './config';
import {
  createRunLogDB,
  createSnapshotStoreDB,
  createScheduler,
} from '@dashboard/tasks';
import type { IntegrationErrorReason } from '@dashboard/contracts';
import { loadRuntimeConfig } from './bootstrap/runtime-config';
import { createPurgeTask } from '@dashboard/tasks';
import { classifyIntegrationError } from '@dashboard/integrations';
import { createRuntimeManager } from './runtime/runtime-manager';

const definitionsRoot = dirname(
  fileURLToPath(import.meta.resolve('@dashboard/definitions')),
);
const iconsDir = join(definitionsRoot, '..', 'icons');

/**
 * Closing the returned server finishes the requests in flight, stops the tasks
 * and closes the database, in that order.
 */
export async function startServer(appConfig: Config) {
  const server = Fastify({
    logger: true,
    routerOptions: {
      maxParamLength: 5000,
    },
  });

  await server.register(fastifyStatic, {
    root: iconsDir,
    prefix: '/icons',
    decorateReply: false,
  });

  const db = await createDatabase();
  const store = createSnapshotStoreDB(db);
  const runLog = createRunLogDB<IntegrationErrorReason>(db);

  const loadConfig = () =>
    loadRuntimeConfig(db, (rows) =>
      createIntegrationRegistry(rows, (msg, meta) => {
        // Use 'err' key so pino's default error serializer picks it up
        server.log.info({ err: meta?.err ?? meta }, msg);
      }),
    );
  const runtimeConfig = await loadConfig();
  const tasks = runtimeConfig.taskDefinitions;
  const purgeTask = createPurgeTask({ db, daysToKeep: 30, logger: server.log });

  const scheduler = createScheduler<IntegrationErrorReason>(
    [...tasks, purgeTask],
    {
      store,
      runLog,
      concurrency: 4,
      classify: (err: unknown) => {
        const result = classifyIntegrationError(err);
        return {
          cause: result.reason,
          detail:
            result.httpStatus === undefined
              ? undefined
              : { httpStatus: result.httpStatus },
        };
      },
      now: () => new Date(),
      onSuccess: (run) =>
        server.log.info(
          { taskId: run.taskId, durationMs: run.durationMs },
          'Tarea completada',
        ),
      onSlow: (run, expectedMs) =>
        server.log.warn(
          { taskId: run.taskId, durationMs: run.durationMs, expectedMs },
          'Tarea lenta',
        ),
    },
  );

  const runtimeManager = createRuntimeManager({
    initialConfig: runtimeConfig,
    scheduler,
    loadConfig,
  });

  const createContext = (_opts: CreateFastifyContextOptions): TRPCContext => ({
    // publicProcedure acquires a leased snapshot separately for each batch call.
    integrations: [],
    runtimeManager,
    logger: server.log,
    store,
    runLog,
    db,
  });

  server.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext,
      onError({ path, type, error }) {
        server.log.error(
          {
            path,
            type,
            error,
          },
          'tRPC request failed',
        );
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });

  // Closing only drops connections that are idle at that moment. Without this, one
  // that is serving a request stays open afterwards until its keep-alive expires.
  let closing = false;
  server.addHook('preClose', (done) => {
    closing = true;
    done();
  });
  server.addHook('onSend', (_request, reply, payload, done) => {
    if (closing) reply.header('connection', 'close');
    done(null, payload);
  });

  server.addHook('onClose', async () => {
    await runtimeManager.stop();
    db.$client.close();
  });

  await server.listen({
    host: appConfig.server.host,
    port: appConfig.server.port,
  });

  console.log(
    `Server running at http://${appConfig.server.host}:${appConfig.server.port}`,
  );

  return server;
}
