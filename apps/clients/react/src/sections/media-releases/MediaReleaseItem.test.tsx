// @vitest-environment happy-dom
import type { MediaReleaseEvent } from '@dashboard/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderUi } from '../../test/dom';
import { MediaReleaseItem } from './MediaReleaseItem';

const release = {
  id: 'one',
  title: 'Arrival',
  type: 'movie',
  description: 'A linguist works to understand visitors.',
  releaseDate: '2016-11-11T00:00:00.000Z',
  runtimeMs: 6_960_000,
  studio: null,
  rating: null,
  genres: ['Drama', 'Sci-Fi', 'Mystery', 'Thriller'],
  href: 'http://media.local/item/one',
  imageUrls: { poster: '', backdrop: '' },
} as unknown as MediaReleaseEvent;

const item = (
  <MediaReleaseItem
    release={release}
    source={{ iconUrl: '', name: 'Jellyfin' }}
    imgDisplay="backdrop"
    showDescriptionTooltip
    showType
    showSource
  />
);

/** The click as the browser would act on it: a cancelled one never follows the link. */
function watchNavigation() {
  const followed: boolean[] = [];
  const listen = (event: Event) => {
    followed.push(!event.defaultPrevented);
    event.preventDefault();
  };
  window.addEventListener('click', listen);
  return { followed, stop: () => window.removeEventListener('click', listen) };
}

describe('media release', () => {
  it('opens a sheet with the description and a link on the first tap', async () => {
    const { user } = renderUi(item);
    const navigation = watchNavigation();

    await user.pointer({
      keys: '[TouchA]',
      target: screen.getByRole('link', { name: /Arrival/ }),
    });

    const sheet = await screen.findByRole('dialog', { name: 'Arrival' });
    navigation.stop();
    expect(navigation.followed).toEqual([false]);
    expect(
      within(sheet).getByText('A linguist works to understand visitors.'),
    ).toBeTruthy();
    expect(within(sheet).getByText('Thriller')).toBeTruthy();
    expect(
      within(sheet).getByRole('link', { name: 'Open' }).getAttribute('href'),
    ).toBe(release.href);

    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('follows the link with a mouse click', async () => {
    const { user } = renderUi(item);
    const navigation = watchNavigation();

    await user.click(screen.getByRole('link', { name: /Arrival/ }));

    navigation.stop();
    expect(navigation.followed).toEqual([true]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
