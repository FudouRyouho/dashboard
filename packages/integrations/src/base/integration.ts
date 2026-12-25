import { removeTrailingSlash } from '@dashboard/common';
import type { IntegrationKind } from '@dashboard/contracts';
import { secretRequirements } from '@dashboard/contracts';
import { IntegrationError } from './integration-error';

export interface IntegrationInput {
  kind: IntegrationKind;
  id: string;
  name: string;
  url: string;
  port?: number;
  externalUrl?: string;
  secrets: { kind: string; value: string }[];
  timeoutMs?: number;
  logger?: (msg: string, meta?: Record<string, unknown>) => void;
}

type QueryParams = Record<
  string,
  Date | boolean | number | string | null | undefined
>;

/**
 * Returns true if the integration input has all required secrets for its kind.
 * Used as a type guard / validation before constructing an Integration instance.
 */
export function hasRequiredSecrets(input: IntegrationInput): boolean {
  const required = secretRequirements[input.kind] ?? [];
  const present = new Set<string>(input.secrets.map((s) => s.kind));
  return required.filter((r) => r.required).every((r) => present.has(r.kind));
}

export abstract class Integration {
  protected readonly baseUrl: string;

  protected readonly externalBaseUrl: string;

  protected readonly timeoutMs: number;

  private readonly _logger?: (
    msg: string,
    meta?: Record<string, unknown>,
  ) => void;

  constructor(protected integration: IntegrationInput) {
    const urlObj = new URL(integration.url);
    // If port is explicitly provided, use it; otherwise use port from URL (if any)
    const port =
      integration.port !== undefined ? integration.port : urlObj.port;
    const base = `${urlObj.protocol}//${urlObj.hostname}`;
    this.baseUrl = port ? `${base}:${port}` : base;
    this.externalBaseUrl = integration.externalUrl
      ? removeTrailingSlash(integration.externalUrl)
      : this.baseUrl;
    this.timeoutMs = integration.timeoutMs ?? 10_000;
    this._logger = integration.logger;
  }

  public get publicIntegration() {
    return {
      kind: this.integration.kind,
      id: this.integration.id,
      name: this.integration.name,
      url: this.externalBaseUrl,
    };
  }

  protected log(msg: string, meta?: Record<string, unknown>): void {
    if (this._logger) {
      this._logger(msg, meta);
    }
  }

  protected getSecretValue(kind: string) {
    const secret = this.integration.secrets.find(
      (secret) => secret.kind === kind,
    );
    if (!secret) {
      throw new Error(`No secret of kind ${kind} was found`);
    }
    return secret.value;
  }

  protected hasSecretValue(kind: string) {
    return this.integration.secrets.some((secret) => secret.kind === kind);
  }

  protected url(path: `/${string}`, queryParams?: QueryParams) {
    return this.createUrl(this.baseUrl, path, queryParams);
  }

  protected externalUrl(path: `/${string}`, queryParams?: QueryParams) {
    return this.createUrl(this.externalBaseUrl, path, queryParams);
  }

  protected async fetchJson<T = unknown>(
    url: URL | string,
    init?: RequestInit,
  ): Promise<T> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const headers = new Headers(init?.headers);
    // qBittorrent WebUI API v2 requires Referer/Origin for CSRF protection.
    // Set them to the same domain and port used in the request Host header.
    headers.set('Referer', this.baseUrl);
    headers.set('Origin', this.baseUrl);
    const res = await fetch(String(url), {
      ...init,
      headers,
      signal: init?.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal,
    });
    if (!res.ok && res.status !== 304) {
      // Read error body for context (e.g., Prometheus returns { status, errorType, error })
      let errorBody: unknown;
      try {
        errorBody = await res.json();
      } catch {
        // Ignore if body is not JSON
      }
      const error = IntegrationError.fromHttpResponse(
        res.status,
        res.statusText,
      );
      if (errorBody) {
        // Attach error body as cause for downstream logging
        throw new IntegrationError(
          error.reason,
          `${error.message}: ${JSON.stringify(errorBody)}`,
          error.httpStatus,
          { cause: errorBody },
        );
      }
      throw error;
    }
    // Note: some APIs (Sonarr, Radarr, Prowlarr) don't send Content-Length headers.
    // We still attempt to parse the response as JSON even when content-length is missing.
    // 204 No Content has an empty body (action endpoints like Docker container start/stop).
    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  /**
   * Fetch raw bytes from the API (for non-JSON responses like Docker logs).
   */
  protected async fetchRaw(
    url: URL | string,
    init?: RequestInit,
  ): Promise<Uint8Array> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const headers = new Headers(init?.headers);
    headers.set('Referer', this.baseUrl);
    headers.set('Origin', this.baseUrl);
    const fullUrl = new URL(String(url), this.baseUrl);
    const res = await fetch(fullUrl, {
      ...init,
      headers,
      signal: init?.signal
        ? AbortSignal.any([init.signal, timeoutSignal])
        : timeoutSignal,
    });
    if (!res.ok) {
      let errorBody: unknown;
      try {
        errorBody = await res.json();
      } catch {
        // Ignore
      }
      const error = IntegrationError.fromHttpResponse(
        res.status,
        res.statusText,
      );
      if (errorBody) {
        throw new IntegrationError(
          error.reason,
          `${error.message}: ${JSON.stringify(errorBody)}`,
          error.httpStatus,
          { cause: errorBody },
        );
      }
      throw error;
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  private createUrl(
    baseUrl: string,
    path: `/${string}`,
    queryParams?: QueryParams,
  ) {
    const url = new URL(baseUrl + path);

    if (queryParams) {
      Object.entries(queryParams).forEach(([key, value]) => {
        if (value === null || value === undefined) return;
        url.searchParams.set(
          key,
          value instanceof Date ? value.toISOString() : String(value),
        );
      });
    }
    return url.toString();
  }
}
