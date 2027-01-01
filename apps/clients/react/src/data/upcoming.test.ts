import { describe, expect, it } from 'vitest';
import type { CalendarResult } from '@dashboard/contracts';
import { upcomingEvents } from './upcoming';

const group = (kind: string, ...events: [string, string][]) =>
  ({
    integration: { kind },
    events: events.map(([id, startDate]) => ({ id, title: id, subtitle: null, startDate })),
  }) as unknown as CalendarResult;

describe('upcomingEvents', () => {
  it('lists today and later across sources, soonest first', () => {
    const groups = [
      group('sonarr', ['late', '2027-01-09T10:00:00Z'], ['past', '2026-12-31T10:00:00Z']),
      group('radarr', ['today', '2027-01-01T00:00:00Z']),
    ];

    expect(upcomingEvents(groups, '2027-01-01').map((e) => [e.title, e.day, e.kind])).toEqual([
      ['today', '2027-01-01', 'radarr'],
      ['late', '2027-01-09', 'sonarr'],
    ]);
  });

  it('keeps a running multi-day event, once, on today', () => {
    const running = {
      integration: { kind: 'radarr' },
      events: [
        {
          id: 'running',
          title: 'Running',
          subtitle: null,
          startDate: '2026-12-30T10:00:00Z',
          endDate: '2027-01-03T10:00:00Z',
        },
      ],
    } as unknown as CalendarResult;

    expect(upcomingEvents([running], '2027-01-01').map((e) => e.day)).toEqual(['2027-01-01']);
  });

  it('leads with the series for Sonarr and with the movie for Radarr', () => {
    const named = (kind: string, title: string, subtitle: string) =>
      ({
        integration: { kind },
        events: [{ id: title, title, subtitle, startDate: '2027-01-05T00:00:00Z' }],
      }) as unknown as CalendarResult;
    const groups = [named('sonarr', 'TBA', 'The Series'), named('radarr', 'The Movie', 'The Movie')];

    expect(upcomingEvents(groups, '2027-01-01').map((e) => [e.title, e.subtitle])).toEqual([
      ['The Series', 'TBA'],
      ['The Movie', null],
    ]);
  });
});
