import { beforeEach, describe, expect, it } from 'vitest';

import {
  deleteIntegration,
  fetchDownloads,
  fetchHealth,
  upsertIntegration,
} from './client';

/**
 * The client is plain fetch over /trpc, so the URL it builds is the contract.
 * Every case here asserts the exact request line: a wrong query string is what
 * made `downloads.getAllJobs` return 400 while every happy-path test passed.
 */
const calls: string[] = [];
let nextData: unknown = null;

beforeEach(() => {
  calls.length = 0;
  const mockFetch: typeof fetch = async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ result: { data: nextData } }));
  };
  globalThis.fetch = mockFetch;
});

describe('downloads.getAllJobs', () => {
  it('sends an explicit empty object so the server defaults still apply', async () => {
    nextData = [];

    await fetchDownloads();

    expect(calls).toEqual(['/trpc/downloads.getAllJobs?input=%7B%7D']);
  });
});

describe('procedures without input', () => {
  it('omits the query string instead of sending a bare "?"', async () => {
    nextData = { status: 'ok' };

    await fetchHealth();

    expect(calls).toEqual(['/trpc/health']);
  });
});

describe('integration writes', () => {
  const input = {
    id: 'sonarr-1',
    kind: 'sonarr' as const,
    name: 'Sonarr',
    url: 'http://sonarr.test',
    apiKey: 'test-key',
    port: 8989,
  };

  it('posts the input itself, which the strict server schema requires', async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method} ${String(url)}`);
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ result: {} }));
    }) as typeof fetch;

    await upsertIntegration(input);
    await deleteIntegration('sonarr-1');

    expect(calls).toEqual([
      'POST /trpc/integrations.upsert',
      'POST /trpc/integrations.delete',
    ]);
    expect(bodies).toEqual([input, { id: 'sonarr-1' }]);
  });

  it('rejects with the message the server gave', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { message: 'cannot change kind' } }),
        {
          status: 409,
        },
      )) as typeof fetch;

    await expect(upsertIntegration(input)).rejects.toThrow(
      'cannot change kind',
    );
  });
});
