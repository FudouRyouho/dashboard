import { describe, test, expect, vi } from 'vitest';
import { systemHealthRouter } from './systemHealth';
import {
  createTestIntegration,
  createTestTRPCContext,
  errorFixtures,
} from '@dashboard/testing-utils';

describe('systemHealthRouter', () => {
  describe('getAllMetrics', () => {
    test('returns metrics from all system health integrations', async () => {
      const queryResults = new Map<string, unknown>();
      queryResults.set('cpuUsage', {
        data: {
          result: [
            {
              metric: { instance: '10.0.0.1:9100', job: 'node' },
              value: [1_700_000_000, '42.5'],
            },
          ],
        },
      });
      const integration = createTestIntegration('prometheus', {
        id: 'prom-1',
        name: 'Prometheus',
        getDiscoveredDataAsync: vi.fn().mockResolvedValue({
          instances: ['10.0.0.1:9100'],
          queryResults,
        }),
      });
      const ctx = createTestTRPCContext({ integrations: [integration] });
      const caller = systemHealthRouter.createCaller(ctx);

      const result = await caller.getAllMetrics();
      // Una instancia con datos = una entrada, con su agregado por servidor.
      expect(result).toHaveLength(1);
      expect(result[0]!.integration.id).toBe('prom-1');
      expect(result[0]!.server).toBe('10.0.0.1:9100');
      expect(result[0]!.metrics).toHaveLength(1);
      expect(result[0]!.metrics[0]!.server).toBe('10.0.0.1:9100');
    });

    test('returns empty array when no integrations support system health', async () => {
      const ctx = createTestTRPCContext({ integrations: [] });
      const caller = systemHealthRouter.createCaller(ctx);
      const result = await caller.getAllMetrics();
      expect(result).toEqual([]);
    });
  });

  describe('getMetrics', () => {
    test('returns metrics for a discovered server instance', async () => {
      const server = '10.0.0.1:9100';
      const metrics = {
        server,
        cpu: { usagePercent: 42.5, temperatureCelsius: null },
        memory: { totalBytes: null, availableBytes: null, usagePercent: null },
        disks: [],
        network: [],
        sensors: [],
      };
      const integration = createTestIntegration('prometheus', {
        id: 'prom-1',
        name: 'Prometheus',
        getDiscoveredDataAsync: vi.fn().mockResolvedValue({
          instances: [server],
          queryResults: new Map(),
        }),
        getServerMetricsAsync: vi.fn().mockResolvedValue(metrics),
      });
      const ctx = createTestTRPCContext({ integrations: [integration] });
      const caller = systemHealthRouter.createCaller(ctx);

      const result = await caller.getMetrics({ server });
      expect(result).not.toBeNull();
      expect(result!.integration.id).toBe('prom-1');
      expect(result!.integration.kind).toBe('prometheus');
      expect(result!.metrics).toEqual([metrics]);
    });

    test('returns null when no integration discovers the server instance', async () => {
      const integration = createTestIntegration('prometheus', {
        id: 'prom-1',
        name: 'Prometheus',
        getDiscoveredDataAsync: vi.fn().mockResolvedValue({
          instances: ['10.0.0.1:9100'],
          queryResults: new Map(),
        }),
      });
      const ctx = createTestTRPCContext({ integrations: [integration] });
      const caller = systemHealthRouter.createCaller(ctx);

      const result = await caller.getMetrics({ server: 'missing:9100' });
      expect(result).toBeNull();
    });
  });

  describe('Edge cases (QA validation)', () => {
    test('getAllMetrics when getDiscoveredDataAsync rejects still returns empty', async () => {
      const integration = createTestIntegration('prometheus', {
        id: 'prom-fail',
        name: 'Failing Prometheus',
        getDiscoveredDataAsync: vi
          .fn()
          .mockRejectedValue(
            errorFixtures.integration.unreachable(
              new Error('Connection refused'),
            ),
          ),
      });
      const ctx = createTestTRPCContext({ integrations: [integration] });
      const caller = systemHealthRouter.createCaller(ctx);

      const result = await caller.getAllMetrics();
      // Una integración caída no produce instancias: el array queda vacío.
      expect(result).toEqual([]);
    });

    test('returns empty metrics when retrieving a discovered instance fails', async () => {
      const server = 'node-fail:9100';
      const integration = createTestIntegration('prometheus', {
        id: 'prom-fail',
        name: 'Failing Prometheus',
        getDiscoveredDataAsync: vi.fn().mockResolvedValue({
          instances: [server],
          queryResults: new Map(),
        }),
        getServerMetricsAsync: vi
          .fn()
          .mockRejectedValue(errorFixtures.integration.timeout()),
      });
      const ctx = createTestTRPCContext({ integrations: [integration] });
      const caller = systemHealthRouter.createCaller(ctx);

      const result = await caller.getMetrics({ server });
      expect(result).not.toBeNull();
      expect(result!.integration.id).toBe('prom-fail');
      expect(result!.metrics).toEqual([]);
    });
  });
});
