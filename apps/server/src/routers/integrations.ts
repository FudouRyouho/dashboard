import { createTRPCRouter, publicProcedure, type TRPCContext } from '../trpc';
import { TRPCError } from '@trpc/server';
import { RuntimeManagerStoppingError } from '../runtime/runtime-manager';
import { z } from 'zod';
import type { getIntegrationById, TaskType } from '@dashboard/db';
import { supportsTaskType } from '../tasks/task-capabilities';
import {
  integrationOutputSchema,
  type IntegrationKind,
  type IntegrationOutput,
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

type IntegrationRow = NonNullable<
  Awaited<ReturnType<typeof getIntegrationById>>
>;

function toIntegrationOutput(row: IntegrationRow): IntegrationOutput {
  return {
    ...row,
    kind: row.kind as IntegrationKind,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function requireRuntimeManager(ctx: TRPCContext) {
  if (!ctx.runtimeManager) {
    throw new TRPCError({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Runtime manager is unavailable',
    });
  }
  return ctx.runtimeManager;
}

function assertKindSupportsPolicies(
  { id, kind }: { id: string; kind: IntegrationKind },
  taskTypes: TaskType[],
): void {
  const unsupported = taskTypes.filter(
    (taskType) => !supportsTaskType(kind, taskType),
  );
  if (unsupported.length === 0) return;
  throw new TRPCError({
    code: 'CONFLICT',
    message: `Integration "${id}" cannot change to "${kind}": it has policies for unsupported task types: ${unsupported.sort().join(', ')}`,
  });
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
      return integrations.map(toIntegrationOutput);
    }),

  get: publicProcedure
    .input(z.object({ id: z.string() }))
    .output(integrationOutputSchema.nullable())
    .query(async ({ ctx, input }) => {
      const { getIntegrationById } = await import('@dashboard/db');
      const result = await getIntegrationById(ctx.db, input.id);
      return result ? toIntegrationOutput(result) : null;
    }),

  upsert: publicProcedure
    .input(upsertIntegrationInput)
    .output(integrationOutputSchema)
    .mutation(async ({ ctx, input }) => {
      const { upsertIntegration } = await import('@dashboard/db');
      const result = await upsertIntegration(
        ctx.db,
        input as import('@dashboard/db').UpsertIntegrationInput,
        (taskTypes) => assertKindSupportsPolicies(input, taskTypes),
      );
      await reconcilePersistedMutation(ctx);
      return toIntegrationOutput(result);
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
