import type { IntegrationKind } from '@dashboard/contracts';

/**
 * Base config shared by all MSW handler configs.
 */
export interface BaseHandlerConfig {
  kind: IntegrationKind;
  id: string;
  url: string;
  port: number;
}

/**
 * Union of all handler config types.
 */
export type HandlerConfig =
  | (BaseHandlerConfig & {
      apiKey?: string;
      responses?: {
        calendar?:
          'empty' | 'error_401' | 'error_500' | 'malformed' | 'success';
      };
    })
  | (BaseHandlerConfig & {
      apiKey?: string;
      responses?: {
        items?: 'empty' | 'error_401' | 'error_500' | 'malformed' | 'success';
      };
    })
  | (BaseHandlerConfig & {
      responses?: {
        containers?:
          'empty' | 'error_401' | 'error_500' | 'malformed' | 'success';
        volumes?: 'empty' | 'error_500' | 'success';
        networks?: 'empty' | 'error_500' | 'success';
      };
    })
  | (BaseHandlerConfig & {
      responses?: {
        query?: 'empty' | 'error_401' | 'error_500' | 'malformed' | 'success';
        labelValues?: 'empty' | 'error_500' | 'success';
      };
    })
  | (BaseHandlerConfig & {
      username?: string;
      password?: string;
      responses?: {
        torrents?:
          'empty' | 'error_401' | 'error_500' | 'malformed' | 'success';
        appVersion?: 'error_401' | 'error_500' | 'success';
      };
    });
