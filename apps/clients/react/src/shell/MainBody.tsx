import { useEffect, useState } from 'react';
import type {
  CalendarResult,
  DockerContainersResult,
  IntegrationOutput,
  MediaReleasesResult,
  DownloadClientJobsWithIntegration,
} from '@dashboard/contracts';
import type { ServerMetrics } from '@dashboard/contracts';

import { CalendarBase } from '../sections/calendar/CalendarBase';
import { MediaReleasesBase } from '../sections/media-releases/MediaReleasesBase';
import { DownloadsSectionBase } from '../sections/downloads/DownloadsSectionBase';
import { DockerSectionBase } from '../sections/docker/DockerSectionBase';
import { SystemHealthBase } from '../sections/system-health/SystemHealthBase';
import { IntegrationsBase } from '../sections/integrations/IntegrationsBase';

import * as api from '../api/client';
import type { View } from './header/HeaderTabs';
import classes from './shell.module.css';

type FetchError = { message: string; reason?: string } | null;
interface Rejection { message: string; cause?: { code?: string } }

export function MainBody({ view }: { view: View }) {
  const [calGroups, setCalGroups] = useState<CalendarResult[]>([]);
  const [calError, setCalError] = useState<FetchError>(null);
  const [mediaGroups, setMediaGroups] = useState<MediaReleasesResult[]>([]);
  const [mediaError, setMediaError] = useState<FetchError>(null);
  const [dockerServers, setDockerServers] = useState<DockerContainersResult[]>([]);
  const [dockerError, setDockerError] = useState<FetchError>(null);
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
        (r) => { if (r) setHealthMetrics(r.flatMap((e) => e.metrics)); },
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

  // Both views stay mounted so switching tabs keeps filters and saved changes.
  return (
    <>
      <div className={classes.wrapper} hidden={view !== 'Dashboard'}>
        <div className={classes.grid}>
          <div className={classes.cal}>
            <CalendarBase groups={calGroups} error={calError} />
          </div>
          <div className={classes.media}>
            <MediaReleasesBase groups={mediaGroups} error={mediaError} />
          </div>
          <div className={classes.dl}>
            <DownloadsSectionBase clients={downloadsClients} error={downloadsError} />
          </div>
          <div className={classes.docker}>
            <DockerSectionBase servers={dockerServers} error={dockerError} />
          </div>
          <div className={classes.sys}>
            <SystemHealthBase metrics={healthMetrics} error={healthError} />
          </div>
        </div>
      </div>
      <div hidden={view !== 'Settings'}>
        <IntegrationsBase integrations={ints} error={intsError} />
      </div>
    </>
  );
}
