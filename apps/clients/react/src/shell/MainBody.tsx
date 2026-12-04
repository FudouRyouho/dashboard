import { useEffect, useState } from 'react';
import { SimpleGrid } from '@mantine/core';
import type {
  CalendarResult,
  DockerContainersResult,
  IntegrationOutput,
  MediaReleasesResult,
  DownloadClientJobsWithIntegration,
  ResultStatus,
  SystemHealthEntry,
} from '@dashboard/contracts';
import type { ServerMetrics } from '@dashboard/contracts';

import { CalendarBase } from '../sections/calendar/CalendarBase';
import { MediaReleasesBase } from '../sections/media-releases/MediaReleasesBase';
import { CalendarEventList } from '../sections/calendar/CalendarEventList';
import { DownloadsSectionBase } from '../sections/downloads/DownloadsSectionBase';
import { DockerSectionBase } from '../sections/docker/DockerSectionBase';
import { SystemHealthBase } from '../sections/system-health/SystemHealthBase';
import { IntegrationsBase } from '../sections/integrations/IntegrationsBase';

import * as api from '../api/client';
import { IntegrationIndicator, type IndicatorGroup } from '../components/IntegrationIndicator';

type FetchError = { message: string; reason?: string } | null;
interface Rejection { message: string; cause?: { code?: string } }

/**
 * Mock `ping` por integración (conectado/inaccesible). El server no lo envía
 * hoy — se agrega cuando lo envíe. El `ping` es el dato que falta para conectar
 * el indicador de forma real.
 */
function mockPing(id: string): string {
  return id.includes('local') ? 'inaccesible · timeout 10s' : 'conectado';
}

/** Convierte un grupo real del server (`{ integration, status }`) en el shape
 * que pide el `IntegrationIndicator`, añadiendo el `ping` mock. */
function toIndicatorIntegration(
  integration: { id: string; name: string },
  status: ResultStatus,
) {
  return {
    id: integration.id,
    name: integration.name,
    status,
    ping: mockPing(integration.id),
  };
}

/** Arma el array de secciones para el `IntegrationIndicator`: snapshot real de
 * las secciones que lo traen (calendar/docker/media) + mock para el ping y para
 * las secciones que no devuelven `ResultStatus` (downloads, system-health). */
function buildIndicatorGroups(
  calGroups: CalendarResult[],
  dockerServers: DockerContainersResult[],
  mediaGroups: MediaReleasesResult[],
  downloadsClients: DownloadClientJobsWithIntegration[],
  healthEntries: SystemHealthEntry[],
): IndicatorGroup[] {
  return [
    {
      id: 'calendar',
      name: 'calendar',
      snapshotStatus: calGroups[0]?.status ?? nullSnapshot(),
      integrations: calGroups.map((g) =>
        toIndicatorIntegration(g.integration, g.status),
      ),
    },
    {
      id: 'docker',
      name: 'docker',
      snapshotStatus: dockerServers[0]?.status ?? nullSnapshot(),
      integrations: dockerServers.map((g) =>
        toIndicatorIntegration(g.integration, g.status),
      ),
    },
    {
      id: 'media',
      name: 'media',
      snapshotStatus: mediaGroups[0]?.status ?? nullSnapshot(),
      integrations: mediaGroups.map((g) =>
        toIndicatorIntegration(g.integration, g.status),
      ),
    },
    {
      id: 'downloads',
      name: 'downloads',
      snapshotStatus: nullSnapshot(),
      integrations: downloadsClients.map((g) =>
        toIndicatorIntegration(g.integration, nullSnapshot()),
      ),
    },
    {
      id: 'system-health',
      name: 'system-health',
      snapshotStatus: nullSnapshot(),
      integrations: healthEntries.map((e) =>
        toIndicatorIntegration(e.integration, nullSnapshot()),
      ),
    },
  ];
}

/** `ResultStatus` sin snapshot (mock). */
function nullSnapshot(): ResultStatus {
  return {
    data: null,
    attempt: null,
  };
}

export function MainBody() {
  const [calGroups, setCalGroups] = useState<CalendarResult[]>([]);
  const [calError, setCalError] = useState<FetchError>(null);
  const [mediaGroups, setMediaGroups] = useState<MediaReleasesResult[]>([]);
  const [mediaError, setMediaError] = useState<FetchError>(null);
  const [dockerServers, setDockerServers] = useState<DockerContainersResult[]>([]);
  const [dockerError, setDockerError] = useState<FetchError>(null);
  const [healthEntries, setHealthEntries] = useState<SystemHealthEntry[]>([]);
  const [healthMetrics, setHealthMetrics] = useState<ServerMetrics[]>([]);
  const [healthError, setHealthError] = useState<FetchError>(null);
  const [ints, setInts] = useState<IntegrationOutput[]>([]);
  const [intsError, setIntsError] = useState<FetchError>(null);
  const [downloadsClients, setDownloadsClients] = useState<DownloadClientJobsWithIntegration[]>([]);
  const [downloadsError, setDownloadsError] = useState<FetchError>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void Promise.allSettled([
      api.fetchCalendarEvents().then(
        (r) => { if (r) setCalGroups(r); },
        (e: Rejection) => { setCalError({ message: e.message, reason: e.cause?.code }); }
      ),
      api.fetchMediaReleases().then(
        (r) => { if (r) setMediaGroups(r); },
        (e: Rejection) => { setMediaError({ message: e.message, reason: e.cause?.code }); }
      ),
      api.fetchDockerContainers().then(
        (r) => { if (r) setDockerServers(r); },
        (e: Rejection) => { setDockerError({ message: e.message, reason: e.cause?.code }); }
      ),
      api.fetchSystemHealth().then(
        (r) => { if (r) { setHealthEntries(r); setHealthMetrics(r.flatMap((e) => e.metrics)); } },
        (e: Rejection) => { setHealthError({ message: e.message, reason: e.cause?.code }); }
      ),
      api.fetchIntegrations().then(
        (r) => { if (r) setInts(r); },
        (e: Rejection) => { setIntsError({ message: e.message, reason: e.cause?.code }); }
      ),
      api.fetchDownloads().then(
        (r) => { if (r) setDownloadsClients(r); },
        (e: Rejection) => { setDownloadsError({ message: e.message, reason: e.cause?.code }); }
      ),
    ]).finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center' }}>Loading...</div>
    );
  }

  return (
    <>
      <SimpleGrid cols={{ xs: 2, lg: 2 }}>
        <div>
          <CalendarBase groups={calGroups} error={calError} />
          <div aria-label="Integration indicator prototype">
            <small>Integration indicator prototype — connectivity is simulated</small>
            <IntegrationIndicator groups={buildIndicatorGroups(calGroups, dockerServers, mediaGroups, downloadsClients, healthEntries)} />
          </div>
        </div>
        <div>
          <CalendarEventList events={calGroups[0]?.events ?? []} />
        </div>
      </SimpleGrid>
      <SimpleGrid cols={{ xs: 2, lg: 2 }}>
        <div>
          <MediaReleasesBase groups={mediaGroups} error={mediaError} />
        </div>
        <div />
      </SimpleGrid>
      <SimpleGrid cols={{ xs: 2, lg: 2 }}>
        <div>
          <DownloadsSectionBase clients={downloadsClients} error={downloadsError} />
        </div>
        <div />
      </SimpleGrid>
      <SimpleGrid cols={{ xs: 2, lg: 2 }}>
        <div>
          <DockerSectionBase servers={dockerServers} error={dockerError} />
        </div>
        <div />
      </SimpleGrid>
      <SimpleGrid cols={{ xs: 2, lg: 2 }}>
        <div>
          <SystemHealthBase metrics={healthMetrics} error={healthError} />
        </div>
        <div />
      </SimpleGrid>
      <IntegrationsBase integrations={ints} error={intsError} />
    </>
  );
}
