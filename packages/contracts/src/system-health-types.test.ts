import { describe, expect, test } from 'vitest';
import * as contracts from './index';
import type { ServerMetrics } from './index';

const metrics = (): ServerMetrics => ({
  server: '',
  cpu: { usagePercent: 125, temperatureCelsius: -10 },
  memory: { totalBytes: 1, availableBytes: 2, usagePercent: -25 },
  disks: [
    {
      mountpoint: '',
      totalBytes: 1,
      availableBytes: 2,
      usagePercent: 150,
      readBytesPerSec: -1,
      writeBytesPerSec: 0,
      fstype: '',
      isSystemMount: false,
    },
  ],
  network: [{ device: '', rxBytesPerSec: -1, txBytesPerSec: 0 }],
  sensors: [{ sensorId: '', chip: '', tempCelsius: -10 }],
});

const entry = (value: unknown) => ({
  integration: { kind: 'prometheus', id: '', name: '', url: '' },
  server: '',
  metrics: value,
});

const numericPaths = [
  ['cpu', 'usagePercent'],
  ['cpu', 'temperatureCelsius'],
  ['memory', 'totalBytes'],
  ['memory', 'availableBytes'],
  ['memory', 'usagePercent'],
  ['disks', 0, 'totalBytes'],
  ['disks', 0, 'availableBytes'],
  ['disks', 0, 'usagePercent'],
  ['disks', 0, 'readBytesPerSec'],
  ['disks', 0, 'writeBytesPerSec'],
  ['network', 0, 'rxBytesPerSec'],
  ['network', 0, 'txBytesPerSec'],
  ['sensors', 0, 'tempCelsius'],
] as const;
const stringPaths = [
  ['server'],
  ['disks', 0, 'mountpoint'],
  ['disks', 0, 'fstype'],
  ['network', 0, 'device'],
  ['sensors', 0, 'sensorId'],
  ['sensors', 0, 'chip'],
] as const;
const containerPaths = [
  ['cpu'],
  ['memory'],
  ['disks'],
  ['network'],
  ['sensors'],
] as const;
const requiredPaths = [
  ...numericPaths,
  ...stringPaths,
  ...containerPaths,
  ['disks', 0, 'isSystemMount'],
] as const;

type Path = readonly (string | number)[];
function parentAt(
  value: unknown,
  path: Path,
): Record<string | number, unknown> {
  let parent = value as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) {
    parent = parent[key] as Record<string | number, unknown>;
  }
  return parent;
}
function replace(path: Path, replacement: unknown) {
  const value = metrics();
  parentAt(value, path)[path[path.length - 1]!] = replacement;
  return value;
}
function expectRejected(value: unknown) {
  expect(
    contracts.systemHealthEntrySchema.safeParse(entry(value)).success,
  ).toBe(false);
  expect(
    contracts.systemHealthEntryArraySchema.safeParse([entry(value)]).success,
  ).toBe(false);
}

describe('public system-health contract', () => {
  test('exports a standalone ServerMetrics validator compatible with the existing type', () => {
    const value: ServerMetrics = metrics();
    const parsed: ServerMetrics = contracts.serverMetricsSchema.parse(value);
    expect(parsed).toEqual(value);
  });

  test('preserves finite readings, empty strings, and unconstrained percentages and totals', () => {
    const value = entry([metrics()]);
    expect(contracts.systemHealthEntrySchema.parse(value)).toEqual(value);
    expect(contracts.systemHealthEntryArraySchema.parse([value])).toEqual([
      value,
    ]);
  });

  test('accepts null at every numeric reading without changing the payload', () => {
    const value = metrics();
    for (const path of numericPaths)
      parentAt(value, path)[path[path.length - 1]!] = null;
    expect(contracts.systemHealthEntrySchema.parse(entry([value]))).toEqual(
      entry([value]),
    );
  });

  test('preserves empty metrics and nested arrays', () => {
    expect(contracts.systemHealthEntrySchema.parse(entry([]))).toEqual(
      entry([]),
    );
    const value = { ...metrics(), disks: [], network: [], sensors: [] };
    expect(contracts.systemHealthEntrySchema.parse(entry([value]))).toEqual(
      entry([value]),
    );
  });

  test('preserves unknown keys at every metrics object level', () => {
    const value = metrics();
    const extra = { future: { nested: [1, null, ''] } };
    const extended = {
      ...value,
      extra,
      cpu: { ...value.cpu, extra },
      memory: { ...value.memory, extra },
      disks: value.disks.map((item) => ({ ...item, extra })),
      network: value.network.map((item) => ({ ...item, extra })),
      sensors: value.sensors.map((item) => ({ ...item, extra })),
    };
    expect(contracts.serverMetricsSchema.parse(extended)).toEqual(extended);
    expect(contracts.systemHealthEntrySchema.parse(entry([extended]))).toEqual(
      entry([extended]),
    );
  });

  test('preserves unknown undefined-valued keys at every metrics object level', () => {
    const value = metrics();
    const levels = (item: ServerMetrics) => [
      item,
      item.cpu,
      item.memory,
      item.disks[0]!,
      item.network[0]!,
      item.sensors[0]!,
    ];
    for (const object of levels(value)) {
      Object.assign(object, { futureUndefined: undefined });
    }

    const parsed = contracts.systemHealthEntrySchema.parse(entry([value]))
      .metrics[0]!;
    for (const object of levels(parsed)) {
      expect(Object.hasOwn(object, 'futureUndefined')).toBe(true);
    }
    expect(parsed).toEqual(value);
  });

  test.each([undefined, null, {}, '', 1, true].map((value) => [value]))(
    'rejects a non-array metrics value: %s',
    (value) => {
      expectRejected(value);
    },
  );
  test.each([undefined, null, [], '', 1, true].map((value) => [value]))(
    'rejects a non-object metrics item: %s',
    (value) => {
      expectRejected([value]);
    },
  );
  test.each(requiredPaths.map((path) => [path.join('.'), path] as const))(
    'requires %s without defaults',
    (_label, path) => {
      const value = metrics();
      delete parentAt(value, path)[path[path.length - 1]!];
      expectRejected([value]);
    },
  );
  test.each(numericPaths.map((path) => [path.join('.'), path] as const))(
    'rejects non-finite and non-number readings at %s',
    (_label, path) => {
      for (const invalid of [NaN, Infinity, -Infinity, '1', true, {}, []]) {
        expectRejected([replace(path, invalid)]);
      }
    },
  );
  test.each(stringPaths.map((path) => [path.join('.'), path] as const))(
    'rejects non-strings at %s',
    (_label, path) => {
      for (const invalid of [null, 1, true, {}, []])
        expectRejected([replace(path, invalid)]);
    },
  );
  test.each(containerPaths.map((path) => [path.join('.'), path] as const))(
    'requires the declared container shape at %s',
    (_label, path) => {
      for (const invalid of [
        null,
        1,
        '',
        true,
        path[0] === 'cpu' || path[0] === 'memory' ? [] : {},
      ]) {
        expectRejected([replace(path, invalid)]);
      }
    },
  );
  test('rejects non-object array elements and non-boolean mount flags', () => {
    for (const key of ['disks', 'network', 'sensors']) {
      for (const invalid of [null, [], 1, '', true])
        expectRejected([replace([key], [invalid])]);
    }
    for (const invalid of [null, 'false', 0, {}, []]) {
      expectRejected([replace(['disks', 0, 'isSystemMount'], invalid)]);
    }
  });
});
