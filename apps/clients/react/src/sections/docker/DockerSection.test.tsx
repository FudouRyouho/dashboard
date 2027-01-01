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

  it('says how to fix an empty section', () => {
    renderUi(<DockerSectionBase servers={[]} />);

    expect(screen.getByText('No Docker host connected. Add one in Settings.')).toBeTruthy();
  });
});
