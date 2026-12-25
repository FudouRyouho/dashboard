import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import {
  createConnection,
  runMigrations,
  getAllIntegrations,
  upsertIntegration,
} from '@dashboard/db';
import { createTestTRPCContext } from '@dashboard/testing-utils';
import { http, HttpResponse, setupServer } from '@dashboard/testing-utils/msw';
import { PROMETHEUS_QUERIES } from '../../../../packages/integrations/src/prometheus/promql-queries';
import { createIntegrationRegistry } from '../bootstrap/integrations';
import { systemHealthRouter } from './systemHealth';

const PROMETHEUS_URL = 'http://prometheus-audit.test';
const PROMETHEUS_PORT = 9090;
const PROMETHEUS_BASE = `${PROMETHEUS_URL}:${PROMETHEUS_PORT}`;
const INTEGRATION_ID = 'prom-audit';
const INSTANCE_ID = 'node-audit:9100';
const CPU_QUERY = PROMETHEUS_QUERIES.cpuUsage.promql;
const QUERY_TIMESTAMP = 1_700_000_000;
const migrationsFolder = fileURLToPath(
  new URL('../../../../packages/db/migrations', import.meta.url),
);

const queryRequests: string[] = [];
const server = setupServer(
  http.get(`${PROMETHEUS_BASE}/api/v1/label/instance/values`, () =>
    HttpResponse.json({
      status: 'success',
      data: [INSTANCE_ID],
    }),
  ),
  http.get(`${PROMETHEUS_BASE}/api/v1/query`, ({ request }) => {
    const query = new URL(request.url).searchParams.get('query') ?? '';
    queryRequests.push(query);

    return HttpResponse.json({
      status: 'success',
      data: {
        resultType: 'vector',
        result:
          query === CPU_QUERY
            ? [
                {
                  metric: { instance: INSTANCE_ID, cpu: '0' },
                  value: [QUERY_TIMESTAMP, '42.5'],
                },
              ]
            : [],
      },
    });
  }),
);

describe('systemHealthRouter with a real Prometheus integration', () => {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  afterEach(() => {
    server.resetHandlers();
    queryRequests.length = 0;
  });
  afterAll(() => server.close());

  test('returns metrics for a discovered instance distinct from its integration ID', async () => {
    expect(INTEGRATION_ID).not.toBe(INSTANCE_ID);
    const db = createConnection(':memory:');

    try {
      await runMigrations(db, migrationsFolder);
      await upsertIntegration(db, {
        id: INTEGRATION_ID,
        kind: 'prometheus',
        name: 'Audit Prometheus',
        url: PROMETHEUS_URL,
        port: PROMETHEUS_PORT,
      });

      const registry = createIntegrationRegistry(await getAllIntegrations(db));
      const ctx = createTestTRPCContext({ db });
      ctx.integrations = registry.map(({ integration }) => integration);
      const caller = systemHealthRouter.createCaller(ctx);

      const allMetrics = await caller.getAllMetrics();
      expect(allMetrics).toHaveLength(1);
      expect(allMetrics[0]!.integration.id).toBe(INTEGRATION_ID);
      expect(allMetrics[0]!.server).toBe(INSTANCE_ID);
      expect(allMetrics[0]!.metrics[0]!.cpu.usagePercent).toBe(42.5);
      expect(queryRequests).toContain(CPU_QUERY);

      const instanceMetrics = await caller.getMetrics({ server: INSTANCE_ID });
      expect(instanceMetrics).not.toBeNull();
      expect(instanceMetrics!.integration.id).toBe(INTEGRATION_ID);
      expect(instanceMetrics!.metrics).toHaveLength(1);
      expect(instanceMetrics!.metrics[0]!.server).toBe(INSTANCE_ID);
      expect(instanceMetrics!.metrics[0]!.cpu.usagePercent).toBe(42.5);
    } finally {
      db.$client.close();
    }
  });
});
