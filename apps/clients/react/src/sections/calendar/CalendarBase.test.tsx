// @vitest-environment happy-dom
import type { CalendarResult } from '@dashboard/contracts';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderUi } from '../../test/dom';
import { CalendarBase } from './CalendarBase';

const groups = [
  { integration: { kind: 'radarr' }, events: [] },
] as unknown as CalendarResult[];

const arrow = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-15T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('CalendarBase', () => {
  it('goes back one month and no further', async () => {
    const { user } = renderUi(<CalendarBase groups={groups} />);

    await user.click(arrow('Previous month'));

    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(arrow('Previous month').disabled).toBe(true);
    expect(arrow('Next month').disabled).toBe(false);
  });

  it('goes forward one month and no further', async () => {
    const { user } = renderUi(<CalendarBase groups={groups} />);

    await user.click(arrow('Next month'));

    expect(screen.getByText('February 2027')).toBeTruthy();
    expect(arrow('Next month').disabled).toBe(true);
    expect(arrow('Previous month').disabled).toBe(false);
  });
});
