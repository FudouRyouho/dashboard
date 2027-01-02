/**
 * tRPC HTTP client — plain fetch, no framework deps.
 * Calls the server's /trpc endpoint directly.
 * Queries use GET (input in query string), mutations use POST.
 */

import type {
  CalendarResult,
  DockerContainer,
  DockerContainersResult,
  DownloadClientJobsWithIntegration,
  IntegrationOutput,
  MediaReleasesResult,
  SystemHealthEntry,
  UpsertIntegrationInput,
} from '@dashboard/contracts';

const TRPC_URL = '/trpc';

/** Past this the request is abandoned: a poller waits for each load, so one hung request would
 * leave its block stale without a word. A write may still have happened on the server. */
const REQUEST_TIMEOUT_MS = 30_000;

function asRequestError(error: unknown, otherwise?: string): Error {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'TimeoutError') return new Error('The server did not answer in time');
  return otherwise ? new Error(otherwise) : (error as Error);
}

/**
 * Default calendar window: previous month through the end of the next one.
 * Mirrors the server's calendar task window (3 months).
 */
export function defaultCalendarRange(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const end = new Date(
    now.getFullYear(),
    now.getMonth() + 2,
    0,
    23,
    59,
    59,
    999,
  );
  return {
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

interface TRPCResponseSuccess<TData> {
  result: { data: TData };
}

interface TRPCResponseError {
  result: {
    error: { message: string; code: string; stack?: string };
  };
}

function toQueryString(input: unknown): string {
  if (input === undefined || input === null) return '';
  const params = new URLSearchParams();
  // tRPC expects input as a JSON string in the 'input' query param.
  // An empty object is still an input: the procedure's schema may carry defaults.
  params.append('input', JSON.stringify(input));
  return params.toString();
}

async function callProcedure<TData>(
  path: string,
  input?: unknown,
  method: 'mutation' | 'query' = 'query',
): Promise<TData | null> {
  const isQuery = method === 'query';
  const query = isQuery ? toQueryString(input) : '';
  const url = `${TRPC_URL}/${path}${query ? `?${query}` : ''}`;

  const options: RequestInit = {
    method: isQuery ? 'GET' : 'POST',
    headers: isQuery ? {} : { 'Content-Type': 'application/json' },
    body: isQuery ? undefined : JSON.stringify(input),
  };

  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const response = await fetch(url, { ...options, signal }).catch((error: unknown) => {
    throw asRequestError(error);
  });

  if (!response.ok) {
    // tRPC puts the reason of a refused request in the body.
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    const err = new Error(
      body?.error?.message ??
        `tRPC request failed: ${response.status} ${response.statusText}`,
    );
    console.debug('[tRPC] %s %s → %s', method, path, err.message);
    throw err;
  }

  const data = (await response.json().catch((error: unknown) => {
    throw asRequestError(error, 'The server sent an answer that could not be read');
  })) as TRPCResponseError | TRPCResponseSuccess<TData>;

  if ('error' in data.result) {
    const { code, message } = data.result.error;
    const err = new Error(`tRPC error (${code}): ${message}`);
    console.debug('[tRPC] %s %s → %s', method, path, err.message);
    throw err;
  }

  console.debug('[tRPC] %s %s → ok', method, path);
  return data.result.data;
}

// ─── Health ──────────────────────────────────────────────────
export const fetchHealth = () => callProcedure<{ status: string }>('health');

// ─── Calendar ────────────────────────────────────────────────
export const fetchCalendarEvents = (params?: {
  start?: string;
  end?: string;
}) =>
  callProcedure<CalendarResult[]>(
    'calendar.getEvents',
    params ?? defaultCalendarRange(),
  );

// ─── Media Releases ──────────────────────────────────────────
export const fetchMediaReleases = () =>
  callProcedure<MediaReleasesResult[]>('mediaReleases.getLatest');

// ─── Downloads ───────────────────────────────────────────────
export const fetchDownloads = () =>
  callProcedure<DownloadClientJobsWithIntegration[]>(
    'downloads.getAllJobs',
    {},
  );

// ─── Docker ──────────────────────────────────────────────────
export const fetchDockerContainers = () =>
  callProcedure<DockerContainersResult[]>('docker.getContainers');

export const fetchDockerContainerList = (integrationId: string) =>
  callProcedure<DockerContainer[]>('docker.getContainerList', {
    integrationId,
  });

export const fetchDockerContainerLogs = (params: {
  integrationId: string;
  containerId: string;
  tail?: number | 'all';
  stdout?: boolean;
  stderr?: boolean;
}) => callProcedure<string[]>('docker.getContainerLogs', params);

export const fetchDockerContainerStats = (params: {
  integrationId: string;
  containerId: string;
}) => callProcedure<unknown>('docker.getContainerStats', params);

export const fetchDockerSystemStats = (integrationId: string) =>
  callProcedure<unknown>('docker.getSystemStats', { integrationId });

export const dockerStartAll = (params: {
  integrationId: string;
  ids: string[];
}) => callProcedure<void>('docker.startAll', params, 'mutation');

export const dockerStopAll = (params: {
  integrationId: string;
  ids: string[];
}) => callProcedure<void>('docker.stopAll', params, 'mutation');

export const dockerRestartAll = (params: {
  integrationId: string;
  ids: string[];
}) => callProcedure<void>('docker.restartAll', params, 'mutation');

export const dockerRemoveAll = (params: {
  integrationId: string;
  ids: string[];
}) => callProcedure<void>('docker.removeAll', params, 'mutation');

// ─── System Health ───────────────────────────────────────────
export const fetchSystemHealth = () =>
  callProcedure<SystemHealthEntry[]>('systemHealth.getAllMetrics');

// ─── Integrations ────────────────────────────────────────────
export const fetchIntegrations = () =>
  callProcedure<IntegrationOutput[]>('integrations.list');

export const upsertIntegration = (input: UpsertIntegrationInput) =>
  callProcedure<IntegrationOutput>('integrations.upsert', input, 'mutation');

export const deleteIntegration = (id: string) =>
  callProcedure<void>('integrations.delete', { id }, 'mutation');
