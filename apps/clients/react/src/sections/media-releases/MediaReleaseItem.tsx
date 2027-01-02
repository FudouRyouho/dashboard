// Adapted from Homarr (Apache-2.0) and modified. See THIRD-PARTY-NOTICES.md at the repository root.
import { useState } from 'react';

import {
  Avatar,
  Badge,
  Box,
  Button,
  Drawer,
  Group,
  Image,
  Stack,
  Text,
  TooltipFloating,
  UnstyledButton,
} from '@mantine/core';
import { IconCalendar, IconClock, IconStarFilled } from '@tabler/icons-react';

import type { MediaReleaseEvent } from '@dashboard/contracts';
import { mediaTypeColor } from '@dashboard/definitions';

import { usePressPointer } from '../../components/row-menu';
import { getMantineColor } from '../../theme';
import { OverflowBadge } from './OverflowBadge';
import type { MediaReleaseSourceProps } from './types';

interface MediaReleaseItemProps {
  release: MediaReleaseEvent;
  /** Icon+label of the integration that produced this release. */
  source: MediaReleaseSourceProps;
  imgDisplay: keyof MediaReleaseEvent['imageUrls'];
  showDescriptionTooltip: boolean;
  showType: boolean;
  showSource: boolean;
}

export function MediaReleaseItem({
  release,
  source,
  imgDisplay,
  showDescriptionTooltip,
  showType,
  showSource,
}: MediaReleaseItemProps) {
  const press = usePressPointer();
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <>
      <TooltipFloating
        label={release.description}
        multiline
        disabled={release.description === undefined || !showDescriptionTooltip || sheetOpen}
      >
        <UnstyledButton
          component="a"
          href={release.href}
          target="_blank"
          rel="noopener noreferrer"
          onPointerDown={press.onPointerDown}
          onClick={(event) => {
            if (!press.take().touch) return;
            event.preventDefault();
            setSheetOpen(true);
          }}
          pos="relative"
          p={imgDisplay === 'poster' ? 0 : 4}
        >
          {imgDisplay === 'backdrop' && (
            <Box
              w="100%"
              h="100%"
              pos="absolute"
              top={0}
              left={0}
              style={{
                backgroundImage: `url(${release.imageUrls.backdrop})`,
                borderRadius: 8,
                backgroundRepeat: 'no-repeat',
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                opacity: 0.2,
              }}
            />
          )}
          <Group justify="space-between" h="100%" wrap="nowrap">
            <Group align="start" wrap="nowrap" style={{ zIndex: 0, minWidth: 0 }}>
              {imgDisplay === 'poster' && <Image w={60} src={release.imageUrls.poster} alt={release.title} />}
              <Stack gap={4} style={{ minWidth: 0 }}>
                <Stack gap={0}>
                  {/* A release name without spaces would otherwise widen the whole list. */}
                  <Text size="sm" fw="bold" lineClamp={2} style={{ overflowWrap: 'anywhere' }}>
                    {release.title}
                  </Text>
                </Stack>
                <Group gap={6} style={{ rowGap: 0 }}>
                  <Info icon={IconCalendar} label={formatReleaseDate(release.releaseDate)} />
                  {release.type === 'movie' && release.runtimeMs !== null && (
                    <>
                      <InfoDivider />
                      <Info icon={IconClock} label={`~${Math.round(release.runtimeMs / 60_000)} min`} />
                    </>
                  )}
                  {(release.type === 'movie' || release.type === 'series') && release.studio != null && (
                    <>
                      <InfoDivider />
                      <Info label={release.studio} />
                    </>
                  )}
                  {(release.type === 'movie' || release.type === 'series') && release.rating != null && (
                    <>
                      <InfoDivider />
                      <Info icon={IconStarFilled} label={String(release.rating)} />
                    </>
                  )}
                </Group>
                {release.genres.length > 0 && (
                  <OverflowBadge
                    size="xs"
                    groupGap={4}
                    data={release.genres}
                    overflowCount={3}
                    disablePopover
                    style={{ cursor: 'pointer' }}
                  />
                )}
              </Stack>
            </Group>
            <Stack justify="space-between" align="end" h="100%" style={{ zIndex: 0 }}>
              {showType && (
                <Badge
                  w="max-content"
                  size="xs"
                  color={mediaTypeColor(release.type)}
                  style={{ cursor: 'pointer' }}
                >
                  {release.type}
                </Badge>
              )}
              {showSource && <Avatar size="sm" radius="xl" src={source.iconUrl} alt={source.name} />}
            </Stack>
          </Group>
        </UnstyledButton>
      </TooltipFloating>
      <ReleaseSheet release={release} opened={sheetOpen} onClose={() => setSheetOpen(false)} />
    </>
  );
}

/** What a mouse reads on hover, for a finger: the first tap shows it instead of leaving the page. */
function ReleaseSheet({
  release,
  opened,
  onClose,
}: {
  release: MediaReleaseEvent;
  opened: boolean;
  onClose: () => void;
}) {
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="bottom"
      size="auto"
      title={release.title}
      withCloseButton={false}
    >
      <Stack gap="xs">
        <Text size="xs" c="dimmed">
          {[formatReleaseDate(release.releaseDate), release.type].join(' • ')}
        </Text>
        <Group gap={4}>
          {release.genres.map((genre) => (
            <Badge key={genre} size="xs" variant="light">
              {genre}
            </Badge>
          ))}
        </Group>
        <Text size="sm">{release.description}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Close
          </Button>
          <Button
            component="a"
            href={release.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
          >
            Open
          </Button>
        </Group>
      </Stack>
    </Drawer>
  );
}

function Info({ icon: Icon, label }: { icon?: (props: { size: number; color?: string }) => React.ReactNode; label: string }) {
  return (
    <Group gap={4}>
      {Icon && <Icon size={12} color={getMantineColor('gray', 5)} />}
      <Text size="xs" c="gray.5">
        {label}
      </Text>
    </Group>
  );
}

function InfoDivider() {
  return (
    <Text size="xs" c="dimmed">
      •
    </Text>
  );
}

/**
 * Formats a release date in the interface language.
 * DEUDA: sin i18n en el cliente; si se agrega, tomar el locale de ahi.
 */
function formatReleaseDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
