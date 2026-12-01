import { createTRPCRouter, publicProcedure, type TRPCContext } from '../trpc';
import { TRPCError } from '@trpc/server';
import { getIntegrationFactory } from '@dashboard/integrations';
import {
  getAllPoliciesByIntegrationId,
  getIntegrationById,
  getPolicyByIntegrationAndType,
  upsertTaskPolicy,
  deleteTaskPolicy,
} from '@dashboard/db';
import { z } from 'zod';
import { RuntimeManagerStoppingError } from '../runtime/runtime-manager';

const taskCapability = {
  calendar: 'calendar',
  'media-releases': 'mediaReleases',
  docker: 'docker',
} as const;

type PolicyTaskType = keyof typeof taskCapability;

async function validatePolicyCapability(
  ctx: TRPCContext,
  integrationId: string,
  taskType: PolicyTaskType,
): Promise<void> {
  const integration = await getIntegrationById(ctx.db, integrationId);
  if (!integration) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `Integration "${integrationId}" was not found`,
    });
  }

  const factory = getIntegrationFactory(integration.kind);
  if (!factory) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Integration "${integrationId}" has an unsupported integration kind`,
    });
  }

  if (!factory.metadata.capabilities.includes(taskCapability[taskType])) {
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
      await validatePolicyCapability(ctx, input.integrationId, input.taskType);
      await upsertTaskPolicy(ctx.db, input);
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
