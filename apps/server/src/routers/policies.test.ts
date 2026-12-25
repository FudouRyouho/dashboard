import { describe, test, expect, vi, beforeEach } from 'vitest';
import { policiesRouter } from './policies';
import type { DB } from '@dashboard/db';

// Mock the database functions
const mockGetAllPoliciesByIntegrationId = vi.fn();
const mockGetPolicyByIntegrationAndType = vi.fn();
const mockGetIntegrationById = vi.fn();
const mockUpsertTaskPolicy = vi.fn();
const mockDeleteTaskPolicy = vi.fn();

vi.mock('@dashboard/db', () => ({
  getAllPoliciesByIntegrationId: (
    ...args: Parameters<typeof mockGetAllPoliciesByIntegrationId>
  ) => mockGetAllPoliciesByIntegrationId(...args),
  getPolicyByIntegrationAndType: (
    ...args: Parameters<typeof mockGetPolicyByIntegrationAndType>
  ) => mockGetPolicyByIntegrationAndType(...args),
  // Like the real query: check the stored integration, then write.
  upsertTaskPolicy: async (
    db: DB,
    input: { integrationId: string },
    assertIntegration: (integration: unknown) => void,
  ) => {
    assertIntegration(await mockGetIntegrationById(db, input.integrationId));
    return mockUpsertTaskPolicy(db, input);
  },
  deleteTaskPolicy: (...args: Parameters<typeof mockDeleteTaskPolicy>) =>
    mockDeleteTaskPolicy(...args),
}));

// Mock context factory
function createMockContext(db: DB = {} as DB) {
  return {
    db,
    integrations: [],
    logger: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    store: {
      get: vi.fn(),
      set: vi.fn(),
      delete: vi.fn(),
      has: vi.fn(),
    },
    runLog: {
      insert: vi.fn(),
      list: vi.fn(),
      getLatest: vi.fn(),
    },
  } as any;
}

describe('policiesRouter', () => {
  const mockDb = {} as DB;
  const mockCtx = createMockContext(mockDb);
  const integrationId = 'test-integration-1';
  const kindByTaskType = {
    calendar: 'sonarr',
    'media-releases': 'jellyfin',
    docker: 'docker',
  } as const;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listByIntegration', () => {
    test('returns all policies for an integration', async () => {
      const mockPolicies = [
        {
          id: 'policy-1',
          integrationId,
          taskType: 'calendar' as const,
          everyMs: 3600000,
          runOnStart: true,
          expectedDurationMs: 30000,
          failureMaxAttempts: 3,
          failureCooldownMs: 60000,
        },
        {
          id: 'policy-2',
          integrationId,
          taskType: 'media-releases' as const,
          everyMs: 7200000,
          runOnStart: false,
          expectedDurationMs: 60000,
          failureMaxAttempts: 2,
          failureCooldownMs: 120000,
        },
        {
          id: 'policy-3',
          integrationId,
          taskType: 'docker' as const,
          everyMs: 1800000,
          runOnStart: true,
          expectedDurationMs: 45000,
          failureMaxAttempts: 1,
          failureCooldownMs: 30000,
        },
      ];

      mockGetAllPoliciesByIntegrationId.mockResolvedValue(mockPolicies);

      const caller = policiesRouter.createCaller(mockCtx);
      const result = await caller.listByIntegration({ integrationId });

      expect(mockGetAllPoliciesByIntegrationId).toHaveBeenCalledWith(
        mockDb,
        integrationId,
      );
      expect(result).toEqual(mockPolicies);
      expect(result.length).toBe(3);
    });

    test('returns empty array when no policies exist', async () => {
      mockGetAllPoliciesByIntegrationId.mockResolvedValue([]);

      const caller = policiesRouter.createCaller(mockCtx);
      const result = await caller.listByIntegration({ integrationId });

      expect(mockGetAllPoliciesByIntegrationId).toHaveBeenCalledWith(
        mockDb,
        integrationId,
      );
      expect(result).toEqual([]);
      expect(result.length).toBe(0);
    });
  });

  describe('get', () => {
    const taskTypes = ['calendar', 'media-releases', 'docker'] as const;

    for (const taskType of taskTypes) {
      test(`returns policy for taskType: ${taskType}`, async () => {
        const mockPolicy = {
          id: `policy-${taskType}`,
          integrationId,
          taskType,
          everyMs: 3600000,
          runOnStart: true,
          expectedDurationMs: 30000,
          failureMaxAttempts: 3,
          failureCooldownMs: 60000,
        };

        mockGetPolicyByIntegrationAndType.mockResolvedValue(mockPolicy);

        const caller = policiesRouter.createCaller(mockCtx);
        const result = await caller.get({ integrationId, taskType });

        expect(mockGetPolicyByIntegrationAndType).toHaveBeenCalledWith(
          mockDb,
          integrationId,
          taskType,
        );
        expect(result).toEqual(mockPolicy);
      });
    }

    test('returns null when policy does not exist', async () => {
      mockGetPolicyByIntegrationAndType.mockResolvedValue(null);

      const caller = policiesRouter.createCaller(mockCtx);
      const result = await caller.get({ integrationId, taskType: 'calendar' });

      expect(mockGetPolicyByIntegrationAndType).toHaveBeenCalledWith(
        mockDb,
        integrationId,
        'calendar',
      );
      expect(result).toBeNull();
    });
  });

  describe('upsert', () => {
    const validInput = {
      id: 'new-policy-id',
      integrationId,
      taskType: 'calendar' as const,
      everyMs: 3600000,
      runOnStart: true,
      expectedDurationMs: 30000,
      failureMaxAttempts: 3,
      failureCooldownMs: 60000,
    };

    const taskTypes = ['calendar', 'media-releases', 'docker'] as const;

    for (const taskType of taskTypes) {
      test(`upserts policy for taskType: ${taskType}`, async () => {
        const input = { ...validInput, taskType, id: `policy-${taskType}-new` };
        mockGetIntegrationById.mockResolvedValue({
          id: integrationId,
          kind: kindByTaskType[taskType],
        });
        mockUpsertTaskPolicy.mockResolvedValue(undefined);

        const caller = policiesRouter.createCaller(mockCtx);
        await caller.upsert(input);

        expect(mockUpsertTaskPolicy).toHaveBeenCalledWith(mockDb, input);
      });
    }

    test('rejects a missing integration before persistence', async () => {
      mockGetIntegrationById.mockResolvedValue(null);
      const caller = policiesRouter.createCaller(mockCtx);

      await expect(caller.upsert(validInput)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: `Integration "${integrationId}" was not found`,
      });
      expect(mockUpsertTaskPolicy).not.toHaveBeenCalled();
    });

    test('rejects an unknown persisted integration kind before persistence', async () => {
      mockGetIntegrationById.mockResolvedValue({
        id: integrationId,
        kind: 'unknown-kind',
        apiKey: 'must-not-leak',
        url: 'http://private.test',
      });
      const caller = policiesRouter.createCaller(mockCtx);

      await expect(caller.upsert(validInput)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: `Integration "${integrationId}" has an unsupported integration kind`,
      });
      expect(mockUpsertTaskPolicy).not.toHaveBeenCalled();
    });

    test('rejects a task capability the integration does not support', async () => {
      mockGetIntegrationById.mockResolvedValue({
        id: integrationId,
        kind: 'docker',
        apiKey: 'must-not-leak',
        url: 'http://private.test',
      });
      const caller = policiesRouter.createCaller(mockCtx);

      await expect(caller.upsert(validInput)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: `Integration "${integrationId}" (docker) does not support task type "calendar"`,
      });
      expect(mockUpsertTaskPolicy).not.toHaveBeenCalled();
    });

    test('propagates integration lookup failures before policy side effects', async () => {
      const failure = new Error('integration lookup failed');
      const releaseRuntimeLease = vi.fn();
      mockGetIntegrationById.mockRejectedValueOnce(failure);
      const caller = policiesRouter.createCaller({
        ...mockCtx,
        releaseRuntimeLease,
      });

      await expect(caller.upsert(validInput)).rejects.toThrow(failure.message);
      expect(mockGetIntegrationById).toHaveBeenCalledWith(
        mockDb,
        integrationId,
      );
      expect(mockUpsertTaskPolicy).not.toHaveBeenCalled();
      expect(releaseRuntimeLease).not.toHaveBeenCalled();
    });

    test('validates required fields', async () => {
      const caller = policiesRouter.createCaller(mockCtx);

      // Test invalid everyMs (must be positive integer)
      await expect(
        caller.upsert({ ...validInput, everyMs: -1 }),
      ).rejects.toThrow();

      // Test invalid expectedDurationMs (must be positive integer)
      await expect(
        caller.upsert({ ...validInput, expectedDurationMs: 0 }),
      ).rejects.toThrow();

      // Test invalid failureMaxAttempts (must be >= 0)
      await expect(
        caller.upsert({ ...validInput, failureMaxAttempts: -1 }),
      ).rejects.toThrow();

      // Test invalid failureCooldownMs (must be >= 0)
      await expect(
        caller.upsert({ ...validInput, failureCooldownMs: -1 }),
      ).rejects.toThrow();

      // Test non-integer everyMs
      await expect(
        caller.upsert({ ...validInput, everyMs: 3600000.5 }),
      ).rejects.toThrow();

      // Test non-integer expectedDurationMs
      await expect(
        caller.upsert({ ...validInput, expectedDurationMs: 30000.5 }),
      ).rejects.toThrow();
    });

    test('rejects invalid taskType', async () => {
      const caller = policiesRouter.createCaller(mockCtx);

      await expect(
        caller.upsert({ ...validInput, taskType: 'invalid' as any }),
      ).rejects.toThrow();
    });
  });

  describe('delete', () => {
    const taskTypes = ['calendar', 'media-releases', 'docker'] as const;

    for (const taskType of taskTypes) {
      test(`deletes policy for taskType: ${taskType}`, async () => {
        mockDeleteTaskPolicy.mockResolvedValue(undefined);

        const caller = policiesRouter.createCaller(mockCtx);
        await caller.delete({ integrationId, taskType });

        expect(mockDeleteTaskPolicy).toHaveBeenCalledWith(
          mockDb,
          integrationId,
          taskType,
        );
      });
    }

    test('rejects invalid taskType', async () => {
      const caller = policiesRouter.createCaller(mockCtx);

      await expect(
        caller.delete({ integrationId, taskType: 'invalid' as any }),
      ).rejects.toThrow();
    });
  });
});
