# Third-party notices

This project is MIT licensed (see [LICENSE](LICENSE)), except for the parts below.

## Homarr

Parts of this project are adapted from [Homarr](https://github.com/homarr-labs/homarr), copyright its
authors, and stay under the [Apache License 2.0](LICENSES/homarr-Apache-2.0.txt). The adapted files
have been modified and say so at the top.

| File | Adapted |
| --- | --- |
| `apps/clients/react/src/sections/calendar/CalendarEventList.tsx` | Event list of the calendar popover |
| `apps/clients/react/src/sections/media-releases/OverflowBadge.tsx` | Badges with an overflow popover |
| `apps/clients/react/src/sections/media-releases/MediaReleaseItem.tsx` | Layout of a release |
| `apps/clients/react/src/sections/downloads/DownloadContextMenu.tsx` | Torrent row menu |
| `apps/clients/react/src/sections/downloads/TorrentNameCell.tsx` | Torrent name and card |
| `apps/clients/react/src/sections/docker/DockerContainerContextMenu.tsx` | Container row menu |
| `packages/integrations/src/qbittorrent/qbittorrent-integration.ts` | Torrent state mapping |
| `packages/integrations/src/base/indexer-manager.ts` | Indexer types |
| `packages/common/src/url.ts` | `removeTrailingSlash` |

Other parts of the client and of the integrations follow the way Homarr works and may carry smaller
pieces of its code.
