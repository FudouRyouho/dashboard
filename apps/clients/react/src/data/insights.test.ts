import { describe, expect, it } from 'vitest';

import {
  downloadProblems,
  failedSources,
  fullDisks,
  readableSensors,
  realDisks,
  unhealthyContainers,
} from './insights';

describe('insights', () => {
  it('counts downloads with errors and stalled ones across clients', () => {
    const clients = [
      { items: [{ state: 'error' }, { state: 'stalled' }, { state: 'seeding' }] },
      { items: [{ state: 'error' }] },
    ];
    expect(downloadProblems(clients)).toEqual({ errors: 2, stalled: 1 });
  });

  it('counts unhealthy containers only', () => {
    const servers = [
      { containers: [{ Health: { Status: 'unhealthy' } }, { Health: { Status: 'healthy' } }, {}] },
    ];
    expect(unhealthyContainers(servers)).toBe(1);
  });

  it('drops mounts without a size', () => {
    const disks = [{ totalBytes: 0 }, { totalBytes: null }, { totalBytes: 10 }];
    expect(realDisks(disks)).toEqual([{ totalBytes: 10 }]);
  });

  it('counts real disks at 90 percent or more', () => {
    const disks = [
      { totalBytes: 10, usagePercent: 90 },
      { totalBytes: 10, usagePercent: 89 },
      { totalBytes: 0, usagePercent: 100 },
    ];
    expect(fullDisks(disks)).toBe(1);
  });

  it('keeps plausible sensors, hottest first', () => {
    const sensors = [
      { tempCelsius: 0 },
      { tempCelsius: 30 },
      { tempCelsius: -62.5 },
      { tempCelsius: null },
      { tempCelsius: 45 },
    ];
    expect(readableSensors(sensors)).toEqual([{ tempCelsius: 45 }, { tempCelsius: 30 }]);
  });

  it('names the sources whose last attempt failed', () => {
    const groups = [
      { integration: { name: 'Sonarr' }, status: { attempt: { outcome: 'failure' } } },
      { integration: { name: 'Radarr' }, status: { attempt: { outcome: 'success' } } },
      { integration: { name: 'Other' } },
    ];
    expect(failedSources(groups)).toEqual(['Sonarr']);
  });
});
