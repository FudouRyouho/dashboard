import { type MediaReleaseEvent } from '@dashboard/contracts';
import { Integration } from '../base/integration';
import type { JellyfinItem } from './schemas/jellyfin-items';
import { jellyfinItemsResponseSchema } from './schemas/jellyfin-items';
import type { IMediaReleasesIntegration } from '../base/media-releases';

export class JellyfinIntegration
  extends Integration
  implements IMediaReleasesIntegration
{
  async getMediaReleasesAsync(options?: {
    signal?: AbortSignal;
  }): Promise<MediaReleaseEvent[]> {
    const fields = [
      'CommunityRating',
      'Studios',
      'Genres',
      'DateCreated',
      'Overview',
      'Taglines',
      'ChildCount',
      'Status',
      'IndexNumber',
      'ParentIndexNumber',
      'SeriesName',
      'SeriesId',
      'SeasonName',
      'RunTimeTicks',
      'PremiereDate',
    ].join(',');

    // Resolve userId dynamically (Homarr pattern: /Users → first user)
    const usersUrl = this.url('/Users');
    const usersResponse = await this.fetchJson<{ Id: string }[]>(usersUrl, {
      headers: {
        Authorization: `MediaBrowser Token="${this.getSecretValue('apiKey')}"`,
      },
      signal: options?.signal,
    });

    const userId = usersResponse[0]?.Id;
    if (!userId) {
      throw new Error('No users in Jellyfin to resolve userId');
    }

    const url = this.url('/Items/Latest', {
      userId,
      Limit: 40,
      Fields: fields,
    });

    const rawData = await this.fetchJson<unknown>(url, {
      headers: {
        Authorization: `MediaBrowser Token="${this.getSecretValue('apiKey')}"`,
      },
      signal: options?.signal,
    });

    const data = jellyfinItemsResponseSchema.parse(rawData);

    return data.map((item) => this.toMediaRelease(item));
  }

  private toMediaRelease(item: JellyfinItem): MediaReleaseEvent {
    const posterTag = item.ImageTags?.['Primary'];
    const poster = posterTag
      ? this.externalUrl(`/Items/${item.Id}/Images/Primary`, {
          maxHeight: 492,
          maxWidth: 328,
          quality: 90,
          tag: posterTag,
        })
      : null;

    const backdropTag =
      item.BackdropImageTags?.[0] ?? item.ParentBackdropImageTags?.[0];
    const backdropId = item.BackdropImageTags?.length
      ? item.Id
      : item.ParentBackdropItemId;
    const backdrop =
      backdropTag && backdropId
        ? this.externalUrl(`/Items/${backdropId}/Images/Backdrop/0`, {
            maxWidth: 960,
            quality: 70,
            tag: backdropTag,
          })
        : null;

    const href = this.externalUrl(`/web/index.html#!/details`, {
      id: item.Id,
      serverId: item.ServerId,
    });

    const baseFields = {
      id: `${this.integration.id}:jellyfin:${item.Id}`,
      title: item.Name,
      description: item.Overview ?? null,
      releaseDate: item.DateCreated ?? null,
      genres: item.Genres ?? [],
      imageUrls: { poster, backdrop },
      href,
    };

    if (item.Type === 'Movie') {
      return {
        ...baseFields,
        type: 'movie',
        runtimeMs: item.RunTimeTicks
          ? Math.round(item.RunTimeTicks / 10_000)
          : null,
        studio: item.Studios?.[0]?.Name ?? null,
        rating: item.CommunityRating ?? null,
      };
    }

    if (item.Type === 'Episode') {
      return {
        ...baseFields,
        type: 'episode',
        seriesTitle: item.SeriesName,
        seriesId: item.SeriesId,
        seasonNumber: item.ParentIndexNumber,
        episodeNumber: item.IndexNumber,
        runtimeMs: item.RunTimeTicks
          ? Math.round(item.RunTimeTicks / 10_000)
          : null,
      };
    }

    return {
      ...baseFields,
      type: 'series',
      firstAired: item.PremiereDate ?? null,
      childCount: item.ChildCount ?? null,
      // NOTE: removed `status` to avoid collision with `withResultStatus`
      // which adds `status: resultStatusSchema` to the group.
      studio: item.Studios?.[0]?.Name ?? null,
      rating: item.CommunityRating ?? null,
    };
  }
}
