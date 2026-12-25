import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { closeOnSignal } from './shutdown';

const log = { info: vi.fn(), error: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function setup(close: () => Promise<void>) {
  const signals = new EventEmitter();
  const exit = vi.fn();
  closeOnSignal(close, { log, timeoutMs: 1000, signals, exit });
  return { signals, exit };
}

test.each(['SIGTERM', 'SIGINT'])(
  '%s exits with 0 only after closing',
  async (signal) => {
    let finish!: () => void;
    const close = vi.fn(() => new Promise<void>((done) => (finish = done)));
    const { signals, exit } = setup(close);

    signals.emit(signal);
    await vi.advanceTimersByTimeAsync(999);
    expect(exit).not.toHaveBeenCalled();
    finish();
    await vi.advanceTimersByTimeAsync(5000);

    expect(exit.mock.calls).toEqual([[0]]);
  },
);

test('repeated signals close once', async () => {
  const close = vi.fn(async () => {});
  const { signals, exit } = setup(close);

  signals.emit('SIGTERM');
  signals.emit('SIGTERM');
  signals.emit('SIGINT');
  await vi.advanceTimersByTimeAsync(5000);

  expect(close).toHaveBeenCalledTimes(1);
  expect(exit.mock.calls).toEqual([[0]]);
});

test('a failed close exits with 1', async () => {
  const { signals, exit } = setup(() => Promise.reject(new Error('stuck')));

  signals.emit('SIGTERM');
  await vi.advanceTimersByTimeAsync(5000);

  expect(exit.mock.calls).toEqual([[1]]);
  expect(log.error).toHaveBeenCalledTimes(1);
});

test('a close that never ends exits with 1 at the timeout', async () => {
  const { signals, exit } = setup(() => new Promise(() => {}));

  signals.emit('SIGTERM');
  await vi.advanceTimersByTimeAsync(999);
  expect(exit).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);

  expect(exit.mock.calls).toEqual([[1]]);
});
