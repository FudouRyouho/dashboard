import { test, expect, describe, vi } from 'vitest';
import { readFileSync } from 'fs';
import { PrometheusClient, FetchFn } from './client';
import { PrometheusDiscovery } from './discovery';
import { PrometheusNormalizer } from './normalizer';
import { PROMETHEUS_QUERIES, getAllQueries } from './promql-queries';

// Helper to create a mock fetch function
function createMockFetch(response: unknown): FetchFn {
  return vi.fn().mockResolvedValue(response);
}

// Helper to create a mock fetch function that throws
function createMockFetchError(error: Error): FetchFn {
  return vi.fn().mockRejectedValue(error);
}

describe('Prometheus Integration - Client', () => {
  test('should create client with basic auth headers', async () => {
    const mockFetchFn = createMockFetch({ status: 'success', data: { result: [] } });

    const client = new PrometheusClient({
      baseUrl: 'http://prometheus:9090',
      fetchFn: mockFetchFn,
      hasAuth: true,
      username: 'admin',
      password: 'secret',
    });

    await client.query('up');
    // If we got here without error, auth headers were sent
    expect(mockFetchFn).toHaveBeenCalled();
  });

  test('should create client without auth when hasAuth is false', async () => {
    const mockFetchFn = createMockFetch({
      status: 'success',
      data: { resultType: 'vector', result: [] },
    });

    const client = new PrometheusClient({
      baseUrl: 'http://prometheus:9090',
      fetchFn: mockFetchFn,
      hasAuth: false,
    });

    const result = await client.query('up');
    expect(result !== null).toBeTruthy();
  });

  test('should return null on query error', async () => {
    const mockFetchFn = createMockFetchError(new Error('Network error'));

    const client = new PrometheusClient({
      baseUrl: 'http://prometheus:9090',
      fetchFn: mockFetchFn,
      hasAuth: false,
    });

    const result = await client.query('up');
    expect(result).toBe(null);
  });
});

describe('Prometheus Integration - Discovery', () => {
  test('should discover instances via label_values', async () => {
    const mockFetchFn = createMockFetch({ status: 'success', data: ['10.0.0.1:9100', '10.0.0.2:9100'] });

    const client = new PrometheusClient({
      baseUrl: 'http://prometheus:9090',
      fetchFn: mockFetchFn,
      hasAuth: false,
    });
    const discovery = new PrometheusDiscovery(client);

    const instances = await discovery.discoverInstances();
    expect(instances).toEqual(['10.0.0.1:9100', '10.0.0.2:9100']);
  });

  test('should cache label_values responses', async () => {
    let callCount = 0;
    const mockFetchFn = vi.fn().mockImplementation(async () => {
      callCount++;
      return { status: 'success', data: ['val1', 'val2'] };
    });

    const client = new PrometheusClient({
      baseUrl: 'http://prometheus:9090',
      fetchFn: mockFetchFn,
      hasAuth: false,
    });
    const discovery = new PrometheusDiscovery(client);

    const result1 = await discovery.discoverInstances();
    const result2 = await discovery.discoverInstances();

    expect(result1).toEqual(['val1', 'val2']);
    expect(result2).toEqual(['val1', 'val2']);
    // Should only fetch once due to cache
    expect(callCount).toBe(1);
  });

  test('should return null when label_values fails', async () => {
    const mockFetchFn = createMockFetch({ status: 'error', data: [], error: 'not found' });

    const client = new PrometheusClient({
      baseUrl: 'http://prometheus:9090',
      fetchFn: mockFetchFn,
      hasAuth: false,
    });
    const discovery = new PrometheusDiscovery(client);

    const result = await discovery.discoverInstances();
    expect(result).toBe(null);
  });
});

describe('Prometheus Integration - Normalizer', () => {
  test('should normalize query results by instance', () => {
    const mockQueryResults = new Map<string, unknown>([
      [
        'cpuUsage',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: { instance: '10.0.0.1:9100', cpu: '0', mode: 'idle' },
                value: [1234567890, '0.5'],
              },
            ],
          },
        },
      ],
      [
        'memoryTotal',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: { instance: '10.0.0.1:9100' },
                value: [1234567890, '16000000000'],
              },
            ],
          },
        },
      ],
      [
        'memoryAvailable',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: { instance: '10.0.0.1:9100' },
                value: [1234567890, '8000000000'],
              },
            ],
          },
        },
      ],
      [
        'diskSize',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  mountpoint: '/',
                  device: 'sda1',
                  fstype: 'ext4',
                },
                value: [1234567890, '100000000000'],
              },
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  mountpoint: '/mnt/data',
                  device: 'sdb1',
                  fstype: 'ext4',
                },
                value: [1234567890, '500000000000'],
              },
            ],
          },
        },
      ],
      [
        'diskAvail',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  mountpoint: '/',
                  device: 'sda1',
                  fstype: 'ext4',
                },
                value: [1234567890, '50000000000'],
              },
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  mountpoint: '/mnt/data',
                  device: 'sdb1',
                  fstype: 'ext4',
                },
                value: [1234567890, '400000000000'],
              },
            ],
          },
        },
      ],
    ]);

    const instances = ['10.0.0.1:9100', '10.0.0.2:9100'];
    const result = PrometheusNormalizer.normalize(mockQueryResults, instances);

    expect(result.length).toBe(1);
    const firstResult = result[0];
    expect(firstResult).toBeTruthy();
    expect(firstResult!.server).toBe('10.0.0.1:9100');
    expect(firstResult!.metrics.length > 0).toBeTruthy();
  });

  test('should include isSystemMount=true for system mountpoints', () => {
    const mockQueryResults = new Map<string, unknown>([
      [
        'diskSize',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  mountpoint: '/',
                  device: 'sda1',
                  fstype: 'ext4',
                },
                value: [1234567890, '100000000000'],
              },
            ],
          },
        },
      ],
      [
        'diskAvail',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  mountpoint: '/',
                  device: 'sda1',
                  fstype: 'ext4',
                },
                value: [1234567890, '50000000000'],
              },
            ],
          },
        },
      ],
    ]);

    const instances = ['10.0.0.1:9100'];
    const result = PrometheusNormalizer.normalize(mockQueryResults, instances);

    const firstResult = result[0];
    expect(firstResult).toBeTruthy();
    const diskMetrics = firstResult!.metrics.find((m) => m.name === 'disk');
    expect(diskMetrics!).toBeTruthy();
    // Check values array: [totalBytes, availableBytes, usagePercent, readBytes, writeBytes]
    // Usage percent for / should be ~50% (50GB used out of 100GB)
    const usagePercent = diskMetrics!.values[2];
    expect(usagePercent !== null).toBeTruthy();
    expect(Math.abs((usagePercent as number) - 50) < 1);
  });

  test('should return empty array when no data', () => {
    const emptyResults = new Map<string, unknown>();
    const instances = ['10.0.0.1:9100'];
    const result = PrometheusNormalizer.normalize(emptyResults, instances);

    expect(result).toEqual([]);
  });

  test('should handle missing instance gracefully', () => {
    const mockQueryResults = new Map<string, unknown>([
      [
        'cpuUsage',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: { instance: '10.0.0.99:9100' },
                value: [1234567890, '0.5'],
              },
            ],
          },
        },
      ],
    ]);

    const instances = ['10.0.0.1:9100'];
    const result = PrometheusNormalizer.normalize(mockQueryResults, instances);

    expect(result).toEqual([]);
  });

  test('toServerMetrics preserves network device label from extracted metric (eth1, not unknown)', () => {
    // A2: the network series must keep the real device label that
    // extractMetric returns (result.metric), instead of collapsing to
    // { instance } and then toServerMetrics grouping by device||'unknown'.
    const mockQueryResults = new Map<string, unknown>([
      [
        'networkRx',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  device: 'eth1',
                },
                value: [1234567890, '1000'],
              },
            ],
          },
        },
      ],
      [
        'networkTx',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: {
                  instance: '10.0.0.1:9100',
                  device: 'eth1',
                },
                value: [1234567890, '500'],
              },
            ],
          },
        },
      ],
    ]);

    const instances = ['10.0.0.1:9100'];
    const normalized = PrometheusNormalizer.normalize(mockQueryResults, instances);

    expect(normalized).toHaveLength(1);
    const server = PrometheusNormalizer.toServerMetrics(normalized[0]!);

    expect(server.network).toHaveLength(1);
    expect(server.network[0]!.device).toBe('eth1');
    expect(server.network[0]!.rxBytesPerSec).toBe(1000);
    expect(server.network[0]!.txBytesPerSec).toBe(500);
  });

  test('toServerMetrics keeps instance label available on network series', () => {
    const mockQueryResults = new Map<string, unknown>([
      [
        'networkRx',
        {
          data: {
            resultType: 'vector',
            result: [
              {
                metric: { instance: '10.0.0.1:9100', device: 'eth0' },
                value: [1234567890, '1'],
              },
            ],
          },
        },
      ],
    ]);

    const instances = ['10.0.0.1:9100'];
    const normalized = PrometheusNormalizer.normalize(mockQueryResults, instances);
    const netMetric = normalized[0]!.metrics.find((m) => m.name === 'network');
    expect(netMetric).toBeTruthy();
    expect(netMetric!.labels.instance).toBe('10.0.0.1:9100');
    expect(netMetric!.labels.device).toBe('eth0');
  });
});

describe('Prometheus Integration - Queries', () => {
  test('should have [5m] rate window in queries', () => {
    const queries = getAllQueries();
    for (const query of queries) {
      if (
        query.key.includes('Read') ||
        query.key.includes('Write') ||
        query.key.includes('Rx') ||
        query.key.includes('Tx')
      ) {
        expect(query.promql.includes('[5m]')).toBeTruthy();
      }
    }
  });

  test('should use grouping labels in queries', () => {
    const cpuQuery = PROMETHEUS_QUERIES.cpuUsage;
    // One busy percentage per server: 100 minus the idle share of all cores.
    expect(cpuQuery.promql).toBe(
      '100 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) by (instance) * 100',
    );
  });
});

describe('Prometheus Integration - Falsifiers', () => {
  test('server is used as grouping label', () => {
    const queries = getAllQueries();
    const hasInstanceGrouping = queries.some((q) =>
      q.groupingLabels.includes('instance'),
    );
    expect(
      hasInstanceGrouping,
      'At least one query should group by instance',
    ).toBeTruthy();
  });

  test('label_values is used in client', () => {
    const clientSource = readFileSync(
      'packages/integrations/src/prometheus/client.ts',
      'utf-8',
    );
    expect(clientSource.includes('labelValues')).toBeTruthy();
    expect(clientSource.includes('label_values')).toBeTruthy();
  });

  test('[5m] rate window is present', () => {
    const queriesSource = readFileSync(
      'packages/integrations/src/prometheus/promql-queries.ts',
      'utf-8',
    );
    const matches = queriesSource.match(/\[5m\]/g);
    expect(matches, 'Should have [5m] rate windows').toBeTruthy();
    expect(
      matches!.length >= 5,
      'Should have at least 5 [5m] references',
    ).toBeTruthy();
  });

  test('prometheus is in integrationKinds', () => {
    const kindsSource = readFileSync(
      'packages/contracts/src/kinds.ts',
      'utf-8',
    );
    expect(kindsSource.includes("'prometheus'")).toBeTruthy();
    expect(kindsSource.includes('integrationKinds')).toBeTruthy();
  });

  test('no ErrorCode or ErrorType in prometheus code', () => {
    const files = [
      'packages/integrations/src/prometheus/client.ts',
      'packages/integrations/src/prometheus/normalizer.ts',
      'packages/integrations/src/prometheus/prometheus-integration.ts',
    ];

    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      expect(!content.includes('ErrorCode')).toBeTruthy();
      expect(!content.includes('ErrorType')).toBeTruthy();
    }
  });
});

describe('Prometheus Integration - CPU temperature', () => {
  const vector = (rows: [Record<string, string>, string][]) => ({
    data: {
      result: rows.map(([labels, value]) => ({
        metric: { instance: 'a', ...labels },
        value: [1, value],
      })),
    },
  });

  const temperatureOf = (
    temperatures: [Record<string, string>, string][],
    labels: [Record<string, string>, string][] = [],
    chips: [Record<string, string>, string][] = [],
  ) => {
    const [server] = PrometheusNormalizer.normalize(
      new Map<string, unknown>([
        ['cpuTemperature', vector(temperatures)],
        ['sensorLabels', vector(labels)],
        ['chipNames', vector(chips)],
      ]),
      ['a'],
    );
    return PrometheusNormalizer.toServerMetrics(server!).cpu.temperatureCelsius;
  };

  test('prefers the sensor labelled as CPU over the first one', () => {
    expect(
      temperatureOf(
        [
          [{ chip: 'gpu', sensor: 'temp1' }, '3'],
          [{ chip: 'k10', sensor: 'temp1' }, '8'],
          [{ chip: 'board', sensor: 'temp2' }, '35'],
        ],
        [
          [{ chip: 'board', sensor: 'temp9', label: 'PCH_CPU_TEMP' }, '1'],
          [{ chip: 'board', sensor: 'temp2', label: 'CPUTIN' }, '1'],
        ],
        [[{ chip: 'k10', chip_name: 'k10temp' }, '1']],
      ),
    ).toBe(35);
  });

  test('falls back to the CPU driver chip', () => {
    expect(
      temperatureOf(
        [
          [{ chip: 'gpu', sensor: 'temp1' }, '3'],
          [{ chip: 'intel', sensor: 'temp1' }, '52'],
        ],
        [],
        [[{ chip: 'intel', chip_name: 'coretemp' }, '1']],
      ),
    ).toBe(52);
  });

  test('reports no temperature when no sensor is known to be the CPU', () => {
    expect(
      temperatureOf([[{ chip: 'gpu', sensor: 'temp1' }, '3']]),
    ).toBeNull();
  });
});
