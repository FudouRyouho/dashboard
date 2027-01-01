// @vitest-environment happy-dom
import type { CalendarResult } from '@dashboard/contracts';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderUi } from '../../test/dom';
import { UpcomingList } from './UpcomingList';

const group = (...startDates: string[]) =>
  ({
    integration: { kind: 'radarr' },
    events: startDates.map((startDate) => ({ id: startDate, title: startDate, subtitle: null, startDate })),
  }) as unknown as CalendarResult;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('UpcomingList', () => {
  it('labels the next two days by name and the rest by date', () => {
    renderUi(
      <UpcomingList
        groups={[group('2027-01-01T12:00:00Z', '2027-01-02T12:00:00Z', '2027-01-05T12:00:00Z')]}
      />,
    );

    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Tomorrow')).toBeTruthy();
    expect(screen.getByText(/^Tue,? 05 Jan$/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Upcoming' }).tabIndex).toBe(0);
  });

  it('says when nothing is scheduled', () => {
    renderUi(<UpcomingList groups={[group()]} />);

    expect(screen.getByText('Nothing scheduled')).toBeTruthy();
  });

  it('stays out of the way without a calendar source', () => {
    renderUi(<UpcomingList groups={[]} />);

    expect(screen.queryByText('Upcoming')).toBeNull();
  });
});
