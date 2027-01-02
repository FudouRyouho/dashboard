// @vitest-environment happy-dom
import type { IntegrationOutput } from '@dashboard/contracts';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderUi } from '../../test/dom';
import { IntegrationsBase } from './IntegrationsBase';

const stored = {
  id: 'radarr-1',
  kind: 'radarr',
  name: 'Movies',
  url: 'http://radarr',
  externalUrl: null,
  port: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as IntegrationOutput;

describe('IntegrationsBase', () => {
  it('shows a list that arrives after the first one failed', () => {
    const { rerender } = renderUi(
      <IntegrationsBase integrations={[]} error={{ message: 'Server unreachable' }} />,
    );

    rerender(<IntegrationsBase integrations={[stored]} error={null} />);

    expect(screen.getByText('Movies')).toBeTruthy();
  });
});
