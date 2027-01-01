// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderUi } from '../../test/dom';
import { SystemHealthBase } from './SystemHealthBase';

const metrics = [
  {
    integrationName: 'Prometheus',
    server: 'node:9100',
    cpu: { usagePercent: 10, temperatureCelsius: null },
    memory: { usagePercent: 20, totalBytes: 1024, availableBytes: 512 },
    disks: [],
    network: [],
    sensors: [],
  },
] as unknown as Parameters<typeof SystemHealthBase>[0]['metrics'];

describe('system health section', () => {
  it('does not claim a connection state the server never reported', () => {
    renderUi(<SystemHealthBase metrics={metrics} />);

    expect(screen.getByRole('heading', { name: 'Prometheus' })).toBeTruthy();
    expect(screen.queryByText('Online')).toBeNull();
  });
});
