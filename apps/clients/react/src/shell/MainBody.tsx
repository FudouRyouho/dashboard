import type { SystemHealthEntry } from '@dashboard/contracts';

import { CalendarBase } from '../sections/calendar/CalendarBase';
import { MediaReleasesBase } from '../sections/media-releases/MediaReleasesBase';
import { DownloadsSectionBase } from '../sections/downloads/DownloadsSectionBase';
import { DockerSectionBase } from '../sections/docker/DockerSectionBase';
import { SystemHealthBase } from '../sections/system-health/SystemHealthBase';
import { IntegrationsBase } from '../sections/integrations/IntegrationsBase';

import { VisuallyHidden } from '@mantine/core';
import * as api from '../api/client';
import { usePolled } from '../data/usePolled';
import type { View } from './header/HeaderTabs';
import { SectionSlot } from './SectionSlot';
import classes from './shell.module.css';

const SECOND = 1000;

const healthMetrics = (entries: SystemHealthEntry[] | null) =>
  (entries ?? []).flatMap((entry) => entry.metrics);

export function MainBody({ view }: { view: View }) {
  const calendar = usePolled(api.fetchCalendarEvents, 60 * SECOND);
  const media = usePolled(api.fetchMediaReleases, 60 * SECOND);
  const downloads = usePolled(api.fetchDownloads, 5 * SECOND);
  const docker = usePolled(api.fetchDockerContainers, 15 * SECOND);
  const health = usePolled(api.fetchSystemHealth, 10 * SECOND);
  const integrations = usePolled(api.fetchIntegrations, null);

  // Both views stay mounted so switching tabs keeps filters and saved changes.
  return (
    <>
      <VisuallyHidden component="h1">{view}</VisuallyHidden>
      <div className={classes.wrapper} hidden={view !== 'Dashboard'}>
        <div className={classes.grid}>
          <SectionSlot className={classes.cal} title="Calendar" state={calendar}>
            <CalendarBase groups={calendar.data ?? []} error={calendar.error} />
          </SectionSlot>
          <SectionSlot className={classes.media} title="Latest releases" state={media}>
            <MediaReleasesBase groups={media.data ?? []} error={media.error} />
          </SectionSlot>
          <SectionSlot className={classes.dl} title="Downloads" state={downloads}>
            <DownloadsSectionBase clients={downloads.data ?? []} error={downloads.error} />
          </SectionSlot>
          <SectionSlot className={classes.docker} title="Docker containers" state={docker}>
            <DockerSectionBase servers={docker.data ?? []} error={docker.error} />
          </SectionSlot>
          <SectionSlot className={classes.sys} title="System health" state={health}>
            <SystemHealthBase metrics={healthMetrics(health.data)} error={health.error} />
          </SectionSlot>
        </div>
      </div>
      <div hidden={view !== 'Settings'}>
        <SectionSlot title="Integrations" state={integrations}>
          <IntegrationsBase integrations={integrations.data ?? []} error={integrations.error} />
        </SectionSlot>
      </div>
    </>
  );
}
