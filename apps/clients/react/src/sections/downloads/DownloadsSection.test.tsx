// @vitest-environment happy-dom
import type { DownloadClientItem, DownloadClientJobsWithIntegration } from '@dashboard/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderUi } from '../../test/dom';
import { DownloadsSectionBase } from './DownloadsSectionBase';

const torrent = (name: string, state: DownloadClientItem['state']): DownloadClientItem => ({
  type: 'torrent',
  id: name,
  name,
  size: 1024,
  sent: 0,
  downSpeed: 0,
  upSpeed: 0,
  time: 0,
  added: 0,
  state,
  progress: 0.5,
});

const clients: DownloadClientJobsWithIntegration[] = [
  {
    integration: { kind: 'qbittorrent', id: 'qb', name: 'qBittorrent', url: 'http://qb' },
    status: { paused: false, rates: { down: 0, up: 0 }, types: ['torrent'] },
    items: [torrent('Beta', 'error'), torrent('Alpha', 'stalled'), torrent('Gamma', 'seeding')],
  },
];

const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getByText(/Alpha|Beta|Gamma/).textContent);

describe('downloads section', () => {
  it('says how many downloads have errors or are stalled', () => {
    renderUi(<DownloadsSectionBase clients={clients} />);

    expect(screen.getByText('1 error')).toBeTruthy();
    expect(screen.getByText('1 stalled')).toBeTruthy();
    expect(screen.getByText('3/3')).toBeTruthy();
  });

  it('says how to fix an empty section', () => {
    renderUi(<DownloadsSectionBase clients={[]} />);

    expect(screen.getByText('No download client connected. Add one in Settings.')).toBeTruthy();
  });

  it('sorts by the clicked column and flips on the second click', async () => {
    const { user } = renderUi(<DownloadsSectionBase clients={clients} />);
    const byName = screen.getByRole('button', { name: /^Name/ });

    await user.click(byName);
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);

    await user.click(byName);
    expect(names()).toEqual(['Gamma', 'Beta', 'Alpha']);
  });

  it('filters by search text and shows how many are left', async () => {
    const { user } = renderUi(<DownloadsSectionBase clients={clients} />);

    await user.click(screen.getByRole('button', { name: 'Filter downloads' }));
    await user.type(await screen.findByRole('textbox', { name: 'Search torrents' }), 'gam');

    expect(screen.getByText('1/3')).toBeTruthy();
  });

  it('opens the row menu from the keyboard and returns focus on Escape', async () => {
    const { user } = renderUi(<DownloadsSectionBase clients={clients} />);
    const row = screen.getAllByRole('row')[1]!;
    row.focus();

    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menu')).toBeTruthy();

    await user.keyboard('{Escape}');
    await expect.poll(() => screen.queryByRole('menu')).toBeNull();
    await expect.poll(() => document.activeElement).toBe(row);
  });
});
