import type { Integration } from './integration';
import type { PrometheusNormalized, ServerMetrics } from '../prometheus/types';

/**
 * Capability interface for system health metrics.
 */
export interface ISystemHealthIntegration {
  getSystemMetricsAsync(options?: {
    signal?: AbortSignal;
  }): Promise<PrometheusNormalized[]>;
  getServerMetricsAsync(
    server: string,
    options?: {
      signal?: AbortSignal;
      instances?: string[];
      queryResults?: Map<string, unknown>;
    },
  ): Promise<ServerMetrics | null>;
  getDiscoveredDataAsync(options?: {
    signal?: AbortSignal;
  }): Promise<{ instances: string[]; queryResults: Map<string, unknown> }>;
}

/**
 * Type guard for system health capability.
 */
export const supportsSystemHealth = (
  integration: Integration,
): integration is Integration & ISystemHealthIntegration =>
  typeof (integration as Partial<ISystemHealthIntegration>)[
    'getSystemMetricsAsync'
  ] === 'function';
