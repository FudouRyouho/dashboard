// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderUi } from '../test/dom';
import { DataAge, type DataSource } from './DataAge';

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const source = (name: string, age: number | null, failed = false): DataSource => ({
  integration: { id: name, name },
  status: {
    data: age === null ? null : { obtainedAt: ago(age), from: null, to: null },
    attempt: failed
      ? { outcome: 'failure', at: ago(0), reason: 'timeout' }
      : { outcome: 'success', at: ago(0) },
  },
});

describe('data age', () => {
  it('shows the oldest age among the sources that delivered', () => {
    renderUi(<DataAge sources={[source('Sonarr', 5_000), source('Radarr', 2 * HOUR)]} />);

    expect(screen.getByRole('button', { name: 'Updated 2 h ago' })).toBeTruthy();
  });

  it('says there is no data when no source ever delivered', () => {
    renderUi(<DataAge sources={[source('Sonarr', null, true)]} />);

    expect(screen.getByRole('button', { name: 'No data yet' })).toBeTruthy();
  });

  it('details every source in a tooltip opened by a tap', async () => {
    const { user } = renderUi(
      <DataAge sources={[source('Sonarr', 90_000), source('Radarr', 2 * HOUR, true), source('Lidarr', null)]} />,
    );

    await user.pointer({ keys: '[TouchA]', target: screen.getByRole('button') });

    expect(await screen.findByText('Sonarr: updated 1 min ago')).toBeTruthy();
    expect(screen.getByText('Radarr: updated 2 h ago, last refresh failed (timeout)')).toBeTruthy();
    expect(screen.getByText('Lidarr: no data yet')).toBeTruthy();
  });

  it('shows nothing without sources', () => {
    renderUi(<DataAge sources={[]} />);

    expect(screen.queryByRole('button')).toBeNull();
  });
});
