import type { CalendarResult } from '@dashboard/contracts';
import { toLocalDay } from '@dashboard/core';

/** Sonarr names the episode in `title` and the series in `subtitle`; the series is what tells them apart. */
function names(kind: string, title: string, subtitle: string | null) {
  if (kind === 'sonarr' && subtitle) return { title: subtitle, subtitle: title };
  return { title, subtitle: subtitle === title ? null : subtitle };
}

export interface UpcomingEvent {
  id: string;
  /** `YYYY-MM-DD`, the same day the calendar marks for the event. */
  day: string;
  title: string;
  subtitle: string | null;
  /** Integration kind, for its brand color. */
  kind: string;
}

/** Events from `today` on, across every source, soonest first. */
export function upcomingEvents(groups: CalendarResult[], today: string): UpcomingEvent[] {
  return groups
    .flatMap((group) => group.events.map((event) => ({ event, kind: group.integration.kind })))
    .sort((a, b) => Date.parse(a.event.startDate) - Date.parse(b.event.startDate))
    .map(({ event: { id, title, subtitle, startDate }, kind }) => ({
      id,
      ...names(kind, title, subtitle),
      kind,
      day: toLocalDay(startDate),
    }))
    .filter((event) => event.day >= today);
}
