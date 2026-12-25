import type { MediaReleaseEvent } from '@dashboard/contracts';
import type { Integration } from './integration';

export interface IMediaReleasesIntegration {
  getMediaReleasesAsync(options?: {
    signal?: AbortSignal;
  }): Promise<MediaReleaseEvent[]>;
}

const mediaReleasesCapability: keyof IMediaReleasesIntegration =
  'getMediaReleasesAsync';

export const supportsMediaReleases = (
  integration: Integration,
): integration is IMediaReleasesIntegration & Integration =>
  typeof (integration as Partial<IMediaReleasesIntegration>)[
    mediaReleasesCapability
  ] === 'function';
