/** Pure readings of the API data: what is wrong now, and what is noise. */

export function downloadProblems(clients: { items: { state: string }[] }[]) {
  const states = clients.flatMap((client) => client.items.map((item) => item.state));
  return {
    errors: states.filter((state) => state === 'error').length,
    stalled: states.filter((state) => state === 'stalled').length,
  };
}

export function unhealthyContainers(
  servers: { containers: { Health?: { Status?: string } | null }[] }[],
) {
  return servers
    .flatMap((server) => server.containers)
    .filter((container) => container.Health?.Status === 'unhealthy').length;
}

/** Pseudo filesystems report no size, so there is nothing to fill. */
export function realDisks<T extends { totalBytes: number | null }>(disks: T[]): T[] {
  return disks.filter((disk) => (disk.totalBytes ?? 0) > 0);
}

export function fullDisks(disks: { totalBytes: number | null; usagePercent: number | null }[]) {
  return realDisks(disks).filter((disk) => (disk.usagePercent ?? 0) >= 90).length;
}

/** Zero and negative readings come from unconnected probes. Hottest first. */
export function readableSensors<T extends { tempCelsius: number | null }>(sensors: T[]): T[] {
  return sensors
    .filter((sensor) => (sensor.tempCelsius ?? 0) > 0)
    .sort((a, b) => (b.tempCelsius ?? 0) - (a.tempCelsius ?? 0));
}

export function failedSources(
  groups: { integration: { name: string }; status?: { attempt?: { outcome: string } | null } | null }[],
) {
  return groups
    .filter((group) => group.status?.attempt?.outcome === 'failure')
    .map((group) => group.integration.name);
}
