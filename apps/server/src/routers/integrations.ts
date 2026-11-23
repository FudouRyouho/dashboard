import { createTRPCRouter, publicProcedure, type TRPCContext } from '../trpc';
import { TRPCError } from '@trpc/server';
import { RuntimeManagerStoppingError } from '../runtime/runtime-manager';
import { z } from 'zod';
import {
  integrationOutputSchema,
  type IntegrationKind,
  upsertIntegrationInputSchema,
} from '@dashboard/contracts';

const upsertIntegrationInput = upsertIntegrationInputSchema;
const runtimeStatusOutput = z.object({
  desiredRevision: z.number().int().nonnegative(),
  appliedRevision: z.number().int().nonnegative(),
  pending: z.boolean(),
  lastError: z
    .enum(['load_failed', 'prepare_failed', 'drain_timeout', 'apply_failed'])
    .nullable(),
});

function requireRuntimeManager(ctx: TRPCContext) {
  if (!ctx.runtimeManager) {
    throw new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Runtime manager is unavailable',
    });
  }
  return ctx.runtimeManager;
}

async function reconcilePersistedMutation(ctx: TRPCContext): Promise<void> {
  if (!ctx.runtimeManager) return;
  ctx.releaseRuntimeLease?.();
  try {
    await ctx.runtimeManager.reconcile();
  } catch (error) {
    if (!(error instanceof RuntimeManagerStoppingError)) throw error;
    // Shutdown may reject after persistence. Keep the DB write authoritative;
    // startup reloads the saved state even if this response is interrupted.
  }
}

export const integrationsRouter = createTRPCRouter({
  /** Process-local apply status; querying never retries pending changes. */
  runtimeStatus: publicProcedure
    .output(runtimeStatusOutput)
    .query(({ ctx }) => requireRuntimeManager(ctx).status),

  /** Reload persisted desired state and explicitly retry application. */
  retryRuntime: publicProcedure
    .output(runtimeStatusOutput)
    .mutation(async ({ ctx }) => {
      const manager = requireRuntimeManager(ctx);
      ctx.releaseRuntimeLease?.();
      try {
        return await manager.reconcile();
      } catch {
        throw new TRPCError({
          code: 'SERVICE_UNAVAILABLE',
          message: 'Runtime reconciliation is unavailable',
        });
      }
    }),

  list: publicProcedure
    .output(z.array(integrationOutputSchema))
    .query(async ({ ctx }) => {
      const { getAllIntegrations } = await import('@dashboard/db');
      const integrations = await getAllIntegrations(ctx.db);
      return integrations.map((i) => ({
        ...i,
        kind: i.kind as IntegrationKind,
      }));
    }),

  get: publicProcedure
    .input(z.object({ id: z.string() }))
    .output(integrationOutputSchema.nullable())
    .query(async ({ ctx, input }) => {
      const { getIntegrationById } = await import('@dashboard/db');
      const result = await getIntegrationById(ctx.db, input.id);
      if (!result) return null;
      return {
        ...result,
        kind: result.kind as IntegrationKind,
      };
    }),

  upsert: publicProcedure
    .input(upsertIntegrationInput)
    .output(integrationOutputSchema)
    .mutation(async ({ ctx, input }) => {
      const { upsertIntegration } = await import('@dashboard/db');
      const result = await upsertIntegration(
        ctx.db,
        input as import('@dashboard/db').UpsertIntegrationInput,
      );
      await reconcilePersistedMutation(ctx);
      return {
        ...result,
        kind: result.kind as IntegrationKind,
      };
    }),

  delete: publicProcedure
    .input(z.object({ id: z.string() }))
    .output(z.void())
    .mutation(async ({ ctx, input }) => {
      const { deleteIntegration } = await import('@dashboard/db');
      await deleteIntegration(ctx.db, input.id);
      await reconcilePersistedMutation(ctx);
    }),
});
