// @vitest-environment happy-dom
import type { IntegrationOutput } from '@dashboard/contracts';
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderUi } from '../../test/dom';
import { IntegrationCard } from './IntegrationCard';

const stored = (over: Partial<IntegrationOutput> = {}): IntegrationOutput => ({
  id: 'radarr-1',
  kind: 'radarr',
  name: 'Movies',
  url: 'http://radarr',
  externalUrl: null,
  port: 7878,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const card = (integration: IntegrationOutput, onSave = vi.fn().mockResolvedValue(undefined)) => ({
  onSave,
  ...renderUi(<IntegrationCard integration={integration} onSave={onSave} onDelete={vi.fn()} />),
});

const openLink = () => screen.getByRole('link', { name: 'Open Movies' }).getAttribute('href');

describe('integration card', () => {
  it('opens the external URL when there is one', () => {
    card(stored({ externalUrl: 'https://movies.example' }));

    expect(openLink()).toBe('https://movies.example');
  });

  it('opens the server URL with its port otherwise', () => {
    card(stored());

    expect(openLink()).toBe('http://radarr:7878');
  });

  it('keeps stored secrets locked until asked, and does not save meanwhile', async () => {
    const { user } = card(stored());

    await user.click(screen.getByRole('button', { name: 'Configure Movies' }));

    expect(screen.getByLabelText<HTMLInputElement>('apiKey').disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(
      true,
    );
  });

  it('saves the secrets typed after unlocking them, out of reach of autofill', async () => {
    const { user, onSave } = card(stored());

    await user.click(screen.getByRole('button', { name: 'Configure Movies' }));
    await user.click(screen.getByRole('button', { name: 'Change secrets' }));
    const key = screen.getByLabelText<HTMLInputElement>('apiKey');
    expect(key.value).toBe('');
    expect(key.getAttribute('autocomplete')).toBe('new-password');
    await user.type(key, 'test-key');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'test-key' }));
  });

  it('saves an integration without secrets straight away', async () => {
    const { user, onSave } = card(stored({ kind: 'docker', port: 2375 }));

    await user.click(screen.getByRole('button', { name: 'Configure Movies' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(onSave).toHaveBeenCalled();
  });

  it('sends one delete, however many times it is confirmed', async () => {
    const onDelete = vi.fn(() => new Promise<void>(() => {}));
    const { user } = renderUi(
      <IntegrationCard integration={stored()} onSave={vi.fn()} onDelete={onDelete} />,
    );

    await user.click(screen.getByRole('button', { name: 'Configure Movies' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('button', { name: 'Delete' });
    await user.click(confirm);
    await user.click(confirm);

    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('stays open while saving, so a failure is not lost', async () => {
    let fail: (error: Error) => void = () => {};
    const onSave = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    const { user } = card(stored({ kind: 'docker', port: 2375 }), onSave);

    await user.click(screen.getByRole('button', { name: 'Configure Movies' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.keyboard('{Escape}');

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' }).disabled).toBe(true);
    await act(async () => fail(new Error('Refused by the server')));
    expect(screen.getByText('Refused by the server')).toBeTruthy();
  });

  it('forgets a failed delete once the dialog is closed', async () => {
    const onDelete = vi.fn().mockRejectedValue(new Error('Refused by the server'));
    const { user } = renderUi(
      <IntegrationCard integration={stored()} onSave={vi.fn()} onDelete={onDelete} />,
    );
    const openDelete = async () => {
      await user.click(screen.getByRole('button', { name: 'Configure Movies' }));
      await user.click(screen.getByRole('button', { name: 'Delete' }));
    };

    await openDelete();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Refused by the server')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await openDelete();

    expect(screen.queryByText('Refused by the server')).toBeNull();
  });
});
