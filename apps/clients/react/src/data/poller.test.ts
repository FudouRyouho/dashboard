import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startPoller } from './poller';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(options: { intervalMs?: number | null; load?: () => Promise<number> } = {}) {
  let calls = 0;
  const data: number[] = [];
  const errors: string[] = [];
  const state = { hidden: false };
  const load = vi.fn(options.load ?? (() => Promise.resolve(++calls)));
  const poller = startPoller({
    load,
    intervalMs: options.intervalMs === undefined ? 1000 : options.intervalMs,
    onData: (value: number) => data.push(value),
    onError: (error) => errors.push(error.message),
    isHidden: () => state.hidden,
  });
  return { poller, load, data, errors, state };
}

describe('startPoller', () => {
  it('loads at once and again after each interval', async () => {
    const { data } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(data).toEqual([1]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(data).toEqual([1, 2, 3]);
  });

  it('loads only once without an interval', async () => {
    const { load } = setup({ intervalMs: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never overlaps a slow load', async () => {
    const { load } = setup({
      load: () => new Promise((resolve) => setTimeout(() => resolve(1), 5000)),
    });
    await vi.advanceTimersByTimeAsync(4000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reports a failure and keeps polling', async () => {
    let attempt = 0;
    const { data, errors } = setup({
      load: () => (++attempt === 1 ? Promise.reject(new Error('down')) : Promise.resolve(attempt)),
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(errors).toEqual(['down']);
    expect(data).toEqual([2]);
  });

  it('pauses while hidden and loads at once when woken', async () => {
    const { poller, load, state } = setup();
    await vi.advanceTimersByTimeAsync(0);
    state.hidden = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(1);
    state.hidden = false;
    poller.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('delivers nothing and stops loading after stop', async () => {
    const { poller, load, data } = setup();
    poller.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(data).toEqual([]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
