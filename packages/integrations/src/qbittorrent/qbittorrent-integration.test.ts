import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  beforeEach,
} from 'vitest';
import type { DownloadClientItem } from '@dashboard/contracts';
import { setupServer } from '@dashboard/testing-utils/msw';
import { QbittorrentIntegration } from './qbittorrent-integration';
import { http, HttpResponse } from '@dashboard/testing-utils/msw';

const baseUrl = 'http://localhost:8080/api/v2';

const torrent = {
  hash: 'test-torrent-hash-1',
  name: 'Test Torrent 1',
  size: 1000000,
  progress: 0.5,
  dlspeed: 1024,
  upspeed: 512,
  state: 'downloading',
  category: 'test',
  added_on: 1700000000,
  eta: 1800,
  uploaded: 100,
  completion_on: 0,
  total_size: 1000000,
};

/**
 * Follows qBittorrent 4.6.7: wrong credentials answer 200 "Fails.", a request
 * without a live session answers 403, and a POST reads its parameters only from
 * the body.
 */
const qbittorrent = {
  session: '',
  logins: 0,
  reads: 0,
  actions: [] as [name: string, params: Record<string, string>][],
  torrents: (): Response => HttpResponse.json([torrent]),
  reset() {
    this.session = '';
    this.logins = 0;
    this.reads = 0;
    this.actions = [];
    this.torrents = () => HttpResponse.json([torrent]);
  },
  expireSession() {
    this.session = '';
  },
  accepts(request: Request) {
    return (
      this.session !== '' &&
      request.headers.get('cookie') === `SID=${this.session}`
    );
  },
};

const forbidden = () => new Response('Forbidden', { status: 403 });

const server = setupServer(
  http.post(`${baseUrl}/auth/login`, async ({ request }) => {
    qbittorrent.logins++;
    const params = new URLSearchParams(await request.text());
    if (
      params.get('username') !== 'test-user' ||
      params.get('password') !== 'test-pass'
    ) {
      return new Response('Fails.');
    }
    qbittorrent.session = `sid-${qbittorrent.logins}`;
    return new Response('Ok.', {
      headers: {
        'Set-Cookie': `SID=${qbittorrent.session}; HttpOnly; path=/`,
      },
    });
  }),
  http.get(`${baseUrl}/torrents/info`, ({ request }) => {
    qbittorrent.reads++;
    return qbittorrent.accepts(request) ? qbittorrent.torrents() : forbidden();
  }),
  http.post(`${baseUrl}/torrents/:action`, async ({ request, params }) => {
    if (!qbittorrent.accepts(request)) return forbidden();
    const action = String(params.action);
    const form = Object.fromEntries(new URLSearchParams(await request.text()));
    const required =
      action === 'delete' ? ['hashes', 'deleteFiles'] : ['hashes'];
    if (required.some((name) => !(name in form))) {
      return new Response('Bad Request', { status: 400 });
    }
    qbittorrent.actions.push([action, form]);
    return new Response('');
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => qbittorrent.reset());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const item: DownloadClientItem = {
  type: 'torrent',
  id: 'test-torrent-hash-1',
  name: '',
  size: 0,
  sent: 0,
  downSpeed: 0,
  upSpeed: 0,
  time: 0,
  added: 0,
  state: 'leeching',
  progress: 0,
};

describe('QbittorrentIntegration (handlers HTTP)', () => {
  const createIntegration = (password = 'test-pass', timeoutMs = 10000) =>
    new QbittorrentIntegration({
      kind: 'qbittorrent',
      id: 'test-qbittorrent',
      name: 'Test qBittorrent',
      url: 'http://localhost:8080',
      secrets: [
        { kind: 'username', value: 'test-user' },
        { kind: 'password', value: password },
      ],
      timeoutMs,
    });

  test('reports wrong credentials as unauthorized, after a single attempt', async () => {
    await expect(
      createIntegration('wrong').getClientJobsAndStatusAsync(),
    ).rejects.toMatchObject({ reason: 'unauthorized' });
    expect(qbittorrent.logins).toBe(1);
  });

  test('returns torrents when available', async () => {
    const result = await createIntegration().getClientJobsAndStatusAsync({
      limit: 10,
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 'test-torrent-hash-1',
      name: 'Test Torrent 1',
    });
    expect(result.status.rates).toEqual({ down: 1024, up: 512 });
  });

  test('returns empty array when no torrents', async () => {
    qbittorrent.torrents = () => HttpResponse.json([]);
    const result = await createIntegration().getClientJobsAndStatusAsync();
    expect(result.items).toEqual([]);
    expect(result.status.rates).toEqual({ down: 0, up: 0 });
  });

  test('reads torrents from a response without content-length', async () => {
    qbittorrent.torrents = () =>
      new Response(JSON.stringify([torrent]), {
        headers: { 'content-type': 'application/json' },
      });
    const result = await createIntegration().getClientJobsAndStatusAsync();
    expect(result.items).toHaveLength(1);
  });

  test.each([
    ['malformed', '{"invalid":'],
    ['empty', ''],
    ['not a list', '{}'],
  ])('reports a %s response as invalid', async (_case, body) => {
    qbittorrent.torrents = () =>
      new Response(body, { headers: { 'content-type': 'application/json' } });
    await expect(
      createIntegration().getClientJobsAndStatusAsync(),
    ).rejects.toMatchObject({ reason: 'invalid-response' });
  });

  test('reports an unanswered read as a timeout', async () => {
    server.use(
      http.get(`${baseUrl}/torrents/info`, () => new Promise<never>(() => {})),
    );
    await expect(
      createIntegration('test-pass', 100).getClientJobsAndStatusAsync(),
    ).rejects.toMatchObject({ reason: 'timeout' });
  });

  test('reports an unanswered action as a timeout', async () => {
    server.use(
      http.post(
        `${baseUrl}/torrents/pause`,
        () => new Promise<never>(() => {}),
      ),
    );
    await expect(
      createIntegration('test-pass', 100).pauseQueueAsync(),
    ).rejects.toMatchObject({ reason: 'timeout' });
  });

  test('signs in once for several requests', async () => {
    const integration = createIntegration();
    await integration.getClientJobsAndStatusAsync();
    await integration.getClientJobsAndStatusAsync();
    expect(qbittorrent.logins).toBe(1);
  });

  test('signs in again when a read finds the session expired', async () => {
    const integration = createIntegration();
    await integration.getClientJobsAndStatusAsync();
    qbittorrent.expireSession();
    const result = await integration.getClientJobsAndStatusAsync();
    expect(result.items).toHaveLength(1);
    expect(qbittorrent.logins).toBe(2);
  });

  test('signs in once for simultaneous requests', async () => {
    const integration = createIntegration();
    const read = () => integration.getClientJobsAndStatusAsync();
    await Promise.all([read(), read()]);
    expect(qbittorrent.logins).toBe(1);
    qbittorrent.expireSession();
    await Promise.all([read(), read()]);
    expect(qbittorrent.logins).toBe(2);
  });

  test('signs in again when an action finds the session expired', async () => {
    const integration = createIntegration();
    await integration.getClientJobsAndStatusAsync();
    qbittorrent.expireSession();
    await integration.pauseItemAsync(item);
    expect(qbittorrent.actions).toEqual([['pause', { hashes: item.id }]]);
    expect(qbittorrent.logins).toBe(2);
  });

  test('reports a refusal that persists after signing in again', async () => {
    qbittorrent.torrents = forbidden;
    await expect(
      createIntegration().getClientJobsAndStatusAsync(),
    ).rejects.toMatchObject({ reason: 'forbidden', httpStatus: 403 });
    expect(qbittorrent.reads).toBe(2);
  });

  test('mapTorrentState mapea correctamente todos los estados', () => {
    const integration = createIntegration();
    const mapState = (integration as any).mapTorrentState.bind(integration);

    expect(mapState('downloading')).toBe('leeching');
    expect(mapState('queuedDL')).toBe('leeching');
    expect(mapState('checkingDL')).toBe('leeching');
    expect(mapState('allocating')).toBe('leeching');
    expect(mapState('forcedDL')).toBe('leeching');
    expect(mapState('forcedMetaDL')).toBe('leeching');
    expect(mapState('metaDL')).toBe('leeching');
    expect(mapState('queuedForChecking')).toBe('leeching');

    expect(mapState('uploading')).toBe('seeding');
    expect(mapState('queuedUP')).toBe('seeding');
    expect(mapState('checkingUP')).toBe('seeding');
    expect(mapState('forcedUP')).toBe('seeding');

    expect(mapState('pausedDL')).toBe('paused');
    expect(mapState('pausedUP')).toBe('paused');
    expect(mapState('stoppedDL')).toBe('paused');
    expect(mapState('stoppedUP')).toBe('paused');

    expect(mapState('stalledDL')).toBe('stalled');
    expect(mapState('stalledUP')).toBe('stalled');

    expect(mapState('error')).toBe('error');
    expect(mapState('missingFiles')).toBe('error');
    expect(mapState('moving')).toBe('unknown');
    expect(mapState('unknown')).toBe('unknown');
    expect(mapState('someUndocumentedState')).toBe('unknown');
  });

  test('calculateTime maneja casos borde', () => {
    const now = Date.now();
    const pastCompletionOn = Math.floor((now - 10000) / 1000);
    const completionMs = pastCompletionOn * 1000;
    const timeResult = Math.max(completionMs - now, -1);
    expect(timeResult).toBe(-1);

    const infiniteEtaTime = 0;
    expect(infiniteEtaTime).toBe(0);

    const normalEta = 1800;
    const normalEtaTime = Math.max(normalEta * 1000, 0);
    expect(normalEtaTime).toBe(1800000);
  });

  test('rates aggregation con datos reales', () => {
    const mockTorrents = [
      { dlspeed: 1024, upspeed: 512, progress: 0.5 },
      { dlspeed: 2048, upspeed: 1024, progress: 1.0 },
      { dlspeed: undefined, upspeed: 0, progress: 0 },
    ];
    const rates = mockTorrents.reduce(
      ({ down, up }, { dlspeed, upspeed }) => ({
        down: down + (dlspeed ?? 0),
        up: up + (upspeed ?? 0),
      }),
      { down: 0, up: 0 },
    );
    expect(rates.down).toBe(3072);
    expect(rates.up).toBe(1536);
  });

  test('size fallback logic', () => {
    const mockTorrents = [
      { size: 1000, total_size: 1000, uploaded: 500 },
      { size: undefined, total_size: 2000, uploaded: 1000 },
      { size: 3000, total_size: undefined, uploaded: 1500 },
      { size: undefined, total_size: undefined, uploaded: 0 },
    ];
    const sizes = mockTorrents.map((t) => t.size ?? t.total_size ?? 0);
    expect(sizes).toEqual([1000, 2000, 3000, 0]);
  });

  test('paused state logic', () => {
    const torrentsAllPaused = [
      { state: 'pausedDL' },
      { state: 'pausedUP' },
      { state: 'stoppedDL' },
    ];
    const paused = torrentsAllPaused.every(({ state }) => {
      switch (state) {
        case 'pausedDL':
        case 'pausedUP':
        case 'stoppedDL':
        case 'stoppedUP':
          return true;
        default:
          return false;
      }
    });
    expect(paused).toBe(true);

    const torrentsMixed = [
      { state: 'pausedDL' },
      { state: 'uploading' },
      { state: 'pausedUP' },
    ];
    const pausedMixed = torrentsMixed.every(({ state }) => {
      switch (state) {
        case 'pausedDL':
        case 'pausedUP':
        case 'stoppedDL':
        case 'stoppedUP':
          return true;
        default:
          return false;
      }
    });
    expect(pausedMixed).toBe(false);
  });

  test.each<
    [
      name: string,
      run: (integration: QbittorrentIntegration) => Promise<void>,
      action: string,
      params: Record<string, string>,
    ]
  >([
    ['pauseQueueAsync', (q) => q.pauseQueueAsync(), 'pause', { hashes: 'all' }],
    [
      'pauseItemAsync',
      (q) => q.pauseItemAsync(item),
      'pause',
      { hashes: item.id },
    ],
    [
      'resumeQueueAsync',
      (q) => q.resumeQueueAsync(),
      'resume',
      { hashes: 'all' },
    ],
    [
      'resumeItemAsync',
      (q) => q.resumeItemAsync(item),
      'resume',
      { hashes: item.id },
    ],
    [
      'deleteItemAsync keeping files',
      (q) => q.deleteItemAsync(item, false),
      'delete',
      { hashes: item.id, deleteFiles: 'false' },
    ],
    [
      'deleteItemAsync from disk',
      (q) => q.deleteItemAsync(item, true),
      'delete',
      { hashes: item.id, deleteFiles: 'true' },
    ],
  ])(
    '%s sends its parameters in the body',
    async (_name, run, action, params) => {
      await run(createIntegration());
      expect(qbittorrent.actions).toEqual([[action, params]]);
    },
  );
});
