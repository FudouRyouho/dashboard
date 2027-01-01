// @vitest-environment happy-dom
import type { DockerContainer } from '@dashboard/contracts';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderUi } from '../../test/dom';
import { DockerSectionBase } from './DockerSectionBase';

const container = (name: string, health?: 'healthy' | 'unhealthy'): DockerContainer => ({
  Id: name,
  Names: [`/${name}`],
  Image: `${name}:latest`,
  Created: 0,
  State: 'running',
  Status: 'Up 1 hour',
  ...(health && { Health: { Status: health } }),
});

type Servers = Parameters<typeof DockerSectionBase>[0]['servers'];

const servers = [
  {
    integration: { kind: 'docker', id: 'hub', name: 'Hub', url: 'http://docker' },
    containers: [container('caddy', 'healthy'), container('bazarr', 'unhealthy')],
    stats: { containers: { running: 2, total: 2 } },
  },
] as unknown as Servers;

describe('docker section', () => {
  it('reports unhealthy containers in the footer and on their row', () => {
    renderUi(<DockerSectionBase servers={servers} />);

    expect(screen.getByText('1 unhealthy')).toBeTruthy();
    expect(screen.getByLabelText('Unhealthy')).toBeTruthy();
  });

  it('opens the row menu with a tap and not with a plain mouse click', async () => {
    const { user } = renderUi(<DockerSectionBase servers={servers} />);
    const row = screen.getAllByRole('row')[1]!;

    await user.click(row);
    expect(screen.queryByRole('menu')).toBeNull();

    await user.pointer({ keys: '[TouchA]', target: row });
    expect(await screen.findByRole('menu')).toBeTruthy();
  });

  it('says how to fix an empty section', () => {
    renderUi(<DockerSectionBase servers={[]} />);

    expect(screen.getByText('No Docker host connected. Add one in Settings.')).toBeTruthy();
  });
});
