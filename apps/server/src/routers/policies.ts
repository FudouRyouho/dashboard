import { createTRPCRouter, publicProcedure, type TRPCContext } from '../trpc';
import { TRPCError } from '@trpc/server';
import { isKindRegistered } from '@dashboard/integrations';
import {
  getAllPoliciesByIntegrationId,
  getPolicyByIntegrationAndType,
  upsertTaskPolicy,
  deleteTaskPolicy,
  type IntegrationInstanceRow,
  type TaskType,
} from '@dashboard/db';
import { z } from 'zod';
import { RuntimeManagerStoppingError } from '../runtime/runtime-manager';
import { supportsTaskType } from '../tasks/task-capabilities';

function assertPolicySupported(
  integration: IntegrationInstanceRow | null,
  integrationId: string,
  taskType: TaskType,
): void {
  if (!integration) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `Integration "${integrationId}" was not found`,
    });
  }

  if (!isKindRegistered(integration.kind)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Integration "${integrationId}" has an unsupported integration kind`,
    });
  }

  if (!supportsTaskType(integration.kind, taskType)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Integration "${integrationId}" (${integration.kind}) does not support task type "${taskType}"`,
    });
  }
}

async function reconcilePersistedPolicy(ctx: TRPCContext): Promise<void> {
  const manager = ctx.runtimeManager;
  if (!manager) return;

  ctx.releaseRuntimeLease?.();
  try {
    await manager.reconcile();
  } catch (error) {
    if (!(error instanceof RuntimeManagerStoppingError)) throw error;
    // Keep persisted desired state authoritative if shutdown blocks application.
  }
}

export const policiesRouter = createTRPCRouter({
  listByIntegration: publicProcedure
    .input(z.object({ integrationId: z.string() }))
    .query(async ({ ctx, input }) => {
      return await getAllPoliciesByIntegrationId(ctx.db, input.integrationId);
    }),

  get: publicProcedure
    .input(
      z.object({
        integrationId: z.string(),
        taskType: z.enum(['calendar', 'media-releases', 'docker']),
      }),
    )
    .query(async ({ ctx, input }) => {
      return await getPolicyByIntegrationAndType(
        ctx.db,
        input.integrationId,
        input.taskType,
      );
    }),

  upsert: publicProcedure
    .input(
      z.object({
        id: z.string(),
        integrationId: z.string(),
        taskType: z.enum(['calendar', 'media-releases', 'docker']),
        everyMs: z.number().int().positive(),
        runOnStart: z.boolean(),
        expectedDurationMs: z.number().int().positive(),
        failureMaxAttempts: z.number().int().min(0),
        failureCooldownMs: z.number().int().min(0),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await upsertTaskPolicy(ctx.db, input, (integration) =>
        assertPolicySupported(integration, input.integrationId, input.taskType),
      );
      await reconcilePersistedPolicy(ctx);
    }),

  delete: publicProcedure
    .input(
      z.object({
        integrationId: z.string(),
        taskType: z.enum(['calendar', 'media-releases', 'docker']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await deleteTaskPolicy(ctx.db, input.integrationId, input.taskType);
      await reconcilePersistedPolicy(ctx);
    }),
});
