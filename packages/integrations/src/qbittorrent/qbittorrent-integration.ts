// Adapted from Homarr (Apache-2.0) and modified. See THIRD-PARTY-NOTICES.md at the repository root.
import { Integration } from '../base/integration';
import { IntegrationError } from '../base/integration-error';
import type { IDownloadClientIntegration } from '../base/download-client';
import type {
  DownloadClientItem,
  DownloadClientJobsAndStatus,
  DownloadClientStatus,
  GetClientJobsAndStatusInput,
} from '@dashboard/contracts';

export class QbittorrentIntegration
  extends Integration
  implements IDownloadClientIntegration
{
  private authCookie: string | null = null;
  private signIn: Promise<void> | null = null;

  async getClientJobsAndStatusAsync(
    input: GetClientJobsAndStatusInput = {},
    options?: { signal?: AbortSignal },
  ): Promise<DownloadClientJobsAndStatus> {
    const limit = input.limit ?? 50;

    const query: Record<string, number | string> = { limit };
    // qBittorrent's `category` param is a filter: passing an empty string
    // (`category=`) restricts results to torrents WITHOUT a category, not "all".
    // Omit it entirely to fetch every torrent.
    if (input.category) {
      query.category = input.category;
    }

    const torrents = parseTorrents(
      await this.qbRequest('/api/v2/torrents/info', {
        query,
        signal: options?.signal,
      }),
    );

    const rates = torrents.reduce(
      (acc, { dlspeed, upspeed }) => ({
        down: acc.down + (dlspeed ?? 0),
        up: acc.up + (upspeed ?? 0),
      }),
      { down: 0, up: 0 },
    );

    const paused = torrents.every(
      ({ state }) => this.mapTorrentState(state) === 'paused',
    );

    const status: DownloadClientStatus = {
      paused,
      rates,
      types: ['torrent'],
      queueState: 'unknown',
    };

    const items: DownloadClientItem[] = torrents.map(
      (torrent): DownloadClientItem => {
        const state = this.mapTorrentState(torrent.state);
        const progress = torrent.progress ?? 0;

        let time: number;
        if (progress === 1) {
          const completionMs = (torrent.completion_on ?? 0) * 1000;
          time = Math.max(completionMs - Date.now(), -1);
        } else if (torrent.eta === 8640000) {
          time = 0; // infinito
        } else {
          time = Math.max((torrent.eta ?? 0) * 1000, 0);
        }

        return {
          type: 'torrent',
          id: torrent.hash,
          name: torrent.name,
          size: torrent.size ?? torrent.total_size ?? 0,
          sent: torrent.uploaded ?? 0,
          downSpeed: progress !== 1 ? (torrent.dlspeed ?? 0) : 0,
          upSpeed: torrent.upspeed ?? 0,
          time,
          added: (torrent.added_on ?? 0) * 1000,
          state,
          progress,
          category: torrent.category || undefined,
        };
      },
    );

    return { status, items };
  }

  async pauseQueueAsync(options?: { signal?: AbortSignal }): Promise<void> {
    await this.qbRequest('/api/v2/torrents/pause', {
      form: { hashes: 'all' },
      signal: options?.signal,
    });
  }

  async pauseItemAsync(
    item: DownloadClientItem,
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    await this.qbRequest('/api/v2/torrents/pause', {
      form: { hashes: item.id },
      signal: options?.signal,
    });
  }

  async resumeQueueAsync(options?: { signal?: AbortSignal }): Promise<void> {
    await this.qbRequest('/api/v2/torrents/resume', {
      form: { hashes: 'all' },
      signal: options?.signal,
    });
  }

  async resumeItemAsync(
    item: DownloadClientItem,
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    await this.qbRequest('/api/v2/torrents/resume', {
      form: { hashes: item.id },
      signal: options?.signal,
    });
  }

  async deleteItemAsync(
    item: DownloadClientItem,
    fromDisk: boolean,
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    await this.qbRequest('/api/v2/torrents/delete', {
      form: { hashes: item.id, deleteFiles: fromDisk ? 'true' : 'false' },
      signal: options?.signal,
    });
  }

  /** Simultaneous requests share one sign-in. */
  private async authenticateAsync(): Promise<void> {
    if (this.authCookie) return;
    this.signIn ??= this.login().finally(() => {
      this.signIn = null;
    });
    await this.signIn;
  }

  /**
   * Authenticate against qBittorrent WebUI API.
   * Uses username/password form login to obtain a session cookie (SID).
   * qBittorrent does not support API key auth in this integration —
   * only username/password form login (per decision #10 in docs/decisions.md).
   */
  private async login(): Promise<void> {
    const loginUrl = this.url('/api/v2/auth/login');
    const body = new URLSearchParams({
      username: this.getSecretValue('username'),
      password: this.getSecretValue('password'),
    });

    try {
      const res = await fetch(loginUrl, {
        method: 'POST',
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!res.ok) {
        throw IntegrationError.fromHttpResponse(res.status, res.statusText);
      }

      const text = await res.text();
      if (text !== 'Ok.') {
        throw new IntegrationError(
          'unauthorized',
          `qBittorrent auth failed: ${text}`,
        );
      }

      // Parse the SID cookie from Set-Cookie header
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) {
        const sidMatch = setCookie.match(/SID=([^;]+)/);
        if (sidMatch?.[1]) {
          this.authCookie = `SID=${sidMatch[1]}`;
        }
      }
    } catch (error) {
      if (error instanceof IntegrationError) throw error;
      throw IntegrationError.fromTransport(error);
    }
  }

  /**
   * Sends `form` as a POST and `query` as a GET, and returns the response body.
   * qBittorrent ends idle sessions and then answers 403, so a refused request is
   * repeated once with a new session.
   */
  private async qbRequest(
    path: `/${string}`,
    request: {
      query?: Record<string, number | string>;
      form?: Record<string, string>;
      signal?: AbortSignal;
    },
  ): Promise<string> {
    let res = await this.send(path, request);
    if (res.status === 401 || res.status === 403) {
      res = await this.send(path, request);
    }
    if (!res.ok) {
      throw IntegrationError.fromHttpResponse(res.status, res.statusText);
    }
    try {
      return await res.text();
    } catch (error) {
      throw IntegrationError.fromTransport(error);
    }
  }

  /** Forgets the session when qBittorrent refuses it. */
  private async send(
    path: `/${string}`,
    {
      query,
      form,
      signal,
    }: {
      query?: Record<string, number | string>;
      form?: Record<string, string>;
      signal?: AbortSignal;
    },
  ): Promise<Response> {
    await this.authenticateAsync();
    const cookie = this.authCookie;

    try {
      const res = await fetch(this.url(path, query), {
        method: form ? 'POST' : 'GET',
        // qBittorrent reads the parameters of a POST only from its body.
        body: form && new URLSearchParams(form),
        headers: cookie ? { Cookie: cookie } : {},
        signal: AbortSignal.any([
          AbortSignal.timeout(this.timeoutMs),
          ...(signal ? [signal] : []),
        ]),
      });
      if (res.status === 401 || res.status === 403) {
        // Another request may have signed in again meanwhile.
        if (this.authCookie === cookie) this.authCookie = null;
        // Reading the body frees the connection for the next request.
        await res.arrayBuffer();
      }
      return res;
    } catch (error) {
      throw IntegrationError.fromTransport(error);
    }
  }

  private mapTorrentState(state: string): DownloadClientItem['state'] {
    switch (state) {
      case 'allocating':
      case 'checkingDL':
      case 'downloading':
      case 'forcedDL':
      case 'forcedMetaDL':
      case 'metaDL':
      case 'queuedDL':
      case 'queuedForChecking':
        return 'leeching';
      case 'checkingUP':
      case 'forcedUP':
      case 'queuedUP':
      case 'uploading':
        return 'seeding';
      case 'pausedDL':
      case 'pausedUP':
      case 'stoppedDL':
      case 'stoppedUP':
        return 'paused';
      case 'stalledDL':
      case 'stalledUP':
        return 'stalled';
      case 'error':
      case 'missingFiles':
        return 'error';
      case 'checkingResumeData':
      case 'moving':
      case 'unknown':
      default:
        return 'unknown';
    }
  }
}

function parseTorrents(body: string): QBittorrentTorrent[] {
  let torrents: unknown;
  let cause: unknown;
  try {
    torrents = JSON.parse(body);
  } catch (error) {
    cause = error;
  }
  if (!Array.isArray(torrents)) {
    throw new IntegrationError(
      'invalid-response',
      'qBittorrent did not return a list of torrents',
      undefined,
      { cause },
    );
  }
  return torrents as QBittorrentTorrent[];
}

/**
 * Internal type representing qBittorrent torrent fields needed by this integration.
 */
interface QBittorrentTorrent {
  hash: string;
  name: string;
  size: number;
  total_size: number;
  dlspeed: number;
  upspeed: number;
  progress: number;
  eta: number;
  added_on: number;
  completion_on: number | null;
  uploaded: number | null;
  state: string;
  category: string | null;
  priority: number;
  isExpandable: boolean;
  used_ratio: string;
  ratio: number;
  num_leechs: number;
  num_seeds: number;
  isFinished: boolean;
}
