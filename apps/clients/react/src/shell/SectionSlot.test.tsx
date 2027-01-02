// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Polled } from '../data/usePolled';
import { renderUi } from '../test/dom';
import { SectionSlot } from './SectionSlot';

const state = (over: Partial<Polled<unknown>>) =>
  ({ data: [], error: null, loading: false, ...over }) as Polled<unknown>;

const slot = (value: Polled<unknown>, failed?: string[]) => (
  <SectionSlot title="Downloads" state={value} failed={failed}>
    content
  </SectionSlot>
);

describe('SectionSlot', () => {
  it('shows a loader until the first answer', () => {
    renderUi(slot(state({ data: null, loading: true })));

    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText('content')).toBeNull();
  });

  it('names the sources that failed while others answered', () => {
    renderUi(slot(state({}), ['Sonarr']));

    expect(screen.getByLabelText('Could not refresh: Sonarr').textContent).toBe('1 source failing');
  });

  it('keeps the failed sources when the data is also out of date', () => {
    renderUi(slot(state({ error: { message: 'Server unreachable' } }), ['Sonarr']));

    expect(
      screen.getByLabelText('Server unreachable. Could not refresh: Sonarr').textContent,
    ).toBe('Not updating');
  });

  it('hands the status line, with its notice, to a block that has a footer', () => {
    const sources = [{ integration: { id: 'hub', name: 'Hub' } }];

    renderUi(
      <SectionSlot title="Containers" state={state({})} failed={['Hub']} sources={sources}>
        {(line) => <footer>{line}</footer>}
      </SectionSlot>,
    );

    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent).toContain('1 source failing');
    expect(footer.textContent).toContain('No data yet');
  });

  it('keeps a block that fails to render from taking the page with it, until new data', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Block = ({ rows }: { rows: string[] | null }) => <p>{rows!.length} rows</p>;
    const page = (data: string[] | null) => (
      <>
        <SectionSlot title="Downloads" state={state({ data })}>
          <Block rows={data} />
        </SectionSlot>
        <p>rest of the page</p>
      </>
    );

    const { rerender } = renderUi(page(null));

    expect(screen.getByText('This block could not be displayed.')).toBeTruthy();
    expect(screen.getByText('rest of the page')).toBeTruthy();

    rerender(page(['a']));

    expect(screen.getByText('1 rows')).toBeTruthy();
    quiet.mockRestore();
  });
});
