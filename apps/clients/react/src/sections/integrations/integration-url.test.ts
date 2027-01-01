import { describe, expect, it } from 'vitest';

import { integrationUrl } from './integration-url';

describe('integrationUrl', () => {
  it('adds the port to a URL without one', () => {
    expect(integrationUrl('http://host', 8080)).toBe('http://host:8080');
    expect(integrationUrl('http://host/base', 8080)).toBe('http://host:8080/base');
  });

  it('never repeats a port already in the URL', () => {
    expect(integrationUrl('http://host:8080', 8080)).toBe('http://host:8080');
  });

  it('leaves the URL alone without a port', () => {
    expect(integrationUrl('http://host', null)).toBe('http://host');
  });
});
