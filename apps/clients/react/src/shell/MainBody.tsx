import { useRef } from 'react';
import { VisuallyHidden } from '@mantine/core';
import type { IntegrationOutput, SystemHealthEntry } from '@dashboard/contracts';

import { CalendarBase } from '../sections/calendar/CalendarBase';
import { UpcomingList } from '../sections/calendar/UpcomingList';
import { MediaReleasesBase } from '../sections/media-releases/MediaReleasesBase';
import { DownloadsSectionBase } from '../sections/downloads/DownloadsSectionBase';
import { DockerSectionBase } from '../sections/docker/DockerSectionBase';
import { SystemHealthBase } from '../sections/system-health/SystemHealthBase';
import { IntegrationsBase } from '../sections/integrations/IntegrationsBase';

import * as api from '../api/client';
import { downloadProblems, failedSources, fullDisks, unhealthyContainers } from '../data/insights';
import { usePolled } from '../data/usePolled';
import type { View } from './header/HeaderTabs';
import { PageNav } from './PageNav';
import { SectionSlot } from './SectionSlot';
import classes from './shell.module.css';

const SECOND = 1000;
// One array for "no list yet": a new one on every render would read as a new list.
const NO_INTEGRATIONS: IntegrationOutput[] = [];

/** One entry per server, carrying the name the user gave its integration. */
const healthServers = (entries: SystemHealthEntry[] | null) =>
  (entries ?? []).flatMap((entry) =>
    entry.metrics.map((metrics) => ({ ...metrics, integrationName: entry.integration.name })),
  );

export function MainBody({ view }: { view: View }) {
  const calendar = usePolled(api.fetchCalendarEvents, 60 * SECOND);
  const media = usePolled(api.fetchMediaReleases, 60 * SECOND);
  const downloads = usePolled(api.fetchDownloads, 5 * SECOND);
  const docker = usePolled(api.fetchDockerContainers, 15 * SECOND);
  const health = usePolled(api.fetchSystemHealth, 10 * SECOND);
  const integrations = usePolled(api.fetchIntegrations, 15 * SECOND);

  const grid = useRef<HTMLDivElement>(null);
  const servers = healthServers(health.data);

  // Both views stay mounted so switching tabs keeps filters and saved changes.
  return (
    <>
      <VisuallyHidden component="h1">{view}</VisuallyHidden>
      <div className={classes.wrapper} hidden={view !== 'Dashboard'}>
        <div className={classes.grid} ref={grid}>
          <SectionSlot
            className={classes.cal}
            title="Calendar"
            page="overview"
            state={calendar}
            failed={failedSources(calendar.data ?? [])}
            sources={calendar.data ?? []}
          >
            <div className={classes.agenda}>
              <div className={classes.month}>
                <CalendarBase groups={calendar.data ?? []} error={calendar.error} />
              </div>
              <div className={classes.upcoming}>
                <UpcomingList groups={calendar.data ?? []} />
              </div>
            </div>
          </SectionSlot>
          <SectionSlot
            className={classes.media}
            title="Latest releases"
            state={media}
            failed={failedSources(media.data ?? [])}
            sources={media.data ?? []}
          >
            <MediaReleasesBase groups={media.data ?? []} error={media.error} />
          </SectionSlot>
          <SectionSlot className={classes.dl} title="Downloads" page="downloads" state={downloads}>
            <DownloadsSectionBase clients={downloads.data ?? []} error={downloads.error} />
          </SectionSlot>
          <SectionSlot
            className={classes.docker}
            title="Docker containers"
            page="containers"
            state={docker}
            failed={failedSources(docker.data ?? [])}
            sources={docker.data ?? []}
          >
            {(line) => (
              <DockerSectionBase servers={docker.data ?? []} error={docker.error} statusLine={line} />
            )}
          </SectionSlot>
          <SectionSlot className={classes.sys} title="System health" page="health" state={health}>
            <SystemHealthBase metrics={servers} error={health.error} />
          </SectionSlot>
        </div>
        <PageNav
          grid={grid}
          problems={{
            downloads: downloadProblems(downloads.data ?? []).errors,
            containers: unhealthyContainers(docker.data ?? []),
            health: servers.reduce((sum, server) => sum + fullDisks(server.disks), 0),
          }}
        />
      </div>
      <div hidden={view !== 'Settings'} style={{ height: '100%', overflow: 'auto' }}>
        <SectionSlot title="Integrations" state={integrations}>
          <IntegrationsBase integrations={integrations.data ?? NO_INTEGRATIONS} error={integrations.error} />
        </SectionSlot>
      </div>
    </>
  );
}
