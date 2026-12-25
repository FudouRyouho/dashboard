import { initTRPC, TRPCError } from '@trpc/server';
import type { Integration } from '@dashboard/integrations';
import type { RunLog, SnapshotStore } from '@dashboard/tasks';
import type { IntegrationErrorReason } from '@dashboard/contracts';
import type { DB } from '@dashboard/db';
import type { RuntimeManager } from './runtime/runtime-manager';

export interface TRPCContext {
  integrations: Integration[];
  /** Live servers supply this; isolated router callers may omit it. */
  runtimeManager?: RuntimeManager;
  /** Release before reconciling this request's mutation; do not use integrations afterward. */
  releaseRuntimeLease?: () => void;
  logger: AppLogger;
  store: SnapshotStore;
  runLog: RunLog<IntegrationErrorReason>;
  db: DB;
}

const t = initTRPC.context<TRPCContext>().create();

export const publicProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.runtimeManager) return next();
  const lease = ctx.runtimeManager.acquireRequest();
  if (!lease) {
    throw new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Runtime request admission is closed',
    });
  }
  try {
    // A batch can run procedures concurrently. Each needs its own lease,
    // settled with its handler, not with a sibling or a disconnected socket.
    return await next({
      ctx: {
        integrations: lease.integrations,
        releaseRuntimeLease: lease.release,
      },
    });
  } finally {
    lease.release();
  }
});
export const createTRPCRouter = t.router;

export interface AppLogger {
  info(bindings: Record<string, unknown>, message: string): void;
  warn(bindings: Record<string, unknown>, message: string): void;
  error(bindings: Record<string, unknown>, message: string): void;
}
