import { describe, expect, it } from 'vitest';

import { formatTimeRemaining } from './format';

describe('formatTimeRemaining', () => {
  it('shows a dash when the client has no estimate', () => {
    expect(formatTimeRemaining(-1)).toBe('—');
  });

  it('keeps the previous formats', () => {
    expect(formatTimeRemaining(0)).toBe('∞');
    expect(formatTimeRemaining(45_000)).toBe('45s');
    expect(formatTimeRemaining(3 * 3_600_000)).toBe('3h');
  });
});
