import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterEach, expect, test, vi } from 'vitest';
import { connect, upsertIntegration } from '@dashboard/db';
import { createDatabase } from './bootstrap/db';
import { startServer } from './server';

vi.mock('./bootstrap/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('./bootstrap/db')>();
  return { createDatabase: vi.fn(original.createDatabase) };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test('close finishes the request in flight and closes the database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'server-close-'));
  const path = join(dir, 'test.sqlite');
  vi.stubEnv('DASHBOARD_DB_PATH', path);

  let received!: () => void;
  let respond!: () => void;
  const requestReceived = new Promise<void>((resolve) => (received = resolve));
  const upstream = createServer((request, response) => {
    if (!request.url?.startsWith('/containers/slow/stats')) {
      response.statusCode = 500;
      response.end('{}');
      return;
    }
    respond = () => response.end('{"ok":true}');
    received();
  });
  await new Promise<void>((resolve) =>
    upstream.listen(0, '127.0.0.1', resolve),
  );

  try {
    const seed = await connect(path);
    await upsertIntegration(seed, {
      id: 'docker',
      kind: 'docker',
      name: 'Docker',
      url: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
    });
    seed.$client.close();

    const server = await startServer({
      server: { host: '127.0.0.1', port: 0 },
      database: { path },
    });
    const { port } = server.server.address() as AddressInfo;
    const api = `http://127.0.0.1:${port}/trpc`;
    expect((await fetch(`${api}/health`)).status).toBe(200);

    const input = encodeURIComponent(
      JSON.stringify({ integrationId: 'docker', containerId: 'slow' }),
    );
    const inFlight = fetch(`${api}/docker.getContainerStats?input=${input}`);
    await requestReceived;
    const closed = server.close();
    respond();

    expect(await (await inFlight).json()).toEqual({
      result: { data: { ok: true } },
    });
    // fetch keeps its connection alive; waiting for it to expire takes 72 s.
    await expect(
      Promise.race([closed.then(() => 'closed'), setTimeout(5000, 'waiting')]),
    ).resolves.toBe('closed');
    await expect(fetch(`${api}/health`)).rejects.toThrow();
    const db = await vi.mocked(createDatabase).mock.results[0]?.value;
    expect(db?.$client.open).toBe(false);
  } finally {
    upstream.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
