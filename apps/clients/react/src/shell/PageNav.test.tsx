// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderUi } from '../test/dom';
import { PageNav } from './PageNav';

describe('PageNav', () => {
  it('announces the problem count with the page name', () => {
    renderUi(<PageNav grid={{ current: null }} problems={{ downloads: 5, health: 0 }} />);

    expect(screen.getByRole('button', { name: 'Downloads, 5 with problems' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Health' })).toBeTruthy();
  });

  it('scrolls the grid to the chosen page', async () => {
    const grid = document.createElement('div');
    const page = document.createElement('section');
    page.dataset.page = 'containers';
    Object.defineProperty(page, 'offsetLeft', { value: 780 });
    grid.append(page);
    grid.scrollTo = vi.fn();

    const { user } = renderUi(<PageNav grid={{ current: grid }} problems={{}} />);
    await user.click(screen.getByRole('button', { name: 'Containers' }));

    expect(grid.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: 780 }));
  });
});
