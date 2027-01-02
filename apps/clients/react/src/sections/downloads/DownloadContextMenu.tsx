// Adapted from Homarr (Apache-2.0) and modified. See THIRD-PARTY-NOTICES.md at the repository root.
import { Box, Menu, Portal } from '@mantine/core';
import {
  IconCopy,
  IconInfoCircle,
  IconPlayerPause,
  IconPlayerPlay,
  IconTrash,
  IconTrashX,
} from '@tabler/icons-react';

import type { DownloadClientItem } from '@dashboard/contracts';
import { useRestoreFocus } from '../../components/row-menu';
import { TorrentCard } from './TorrentNameCell';

/** Row the context menu belongs to, plus the screen position it was opened at. */
export interface DownloadContextMenuTarget {
  x: number;
  y: number;
  item: DownloadClientItem;
  clientIndex: number;
  /** Set when the row's hover card is out of reach: the menu opened without a mouse. */
  withCard: boolean;
}

interface DownloadContextMenuProps {
  contextMenu: DownloadContextMenuTarget;
  /** Closes the menu (state lives in the Base, next to the rows that open it). */
  onClose: () => void;
}

export function DownloadContextMenu({ contextMenu, onClose }: DownloadContextMenuProps) {
  useRestoreFocus(true);

  return (
    <Portal>
      <Box
        pos="fixed"
        top={0}
        left={0}
        w="100vw"
        h="100vh"
        style={{ zIndex: 1000 }}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      >
        <Menu
          opened
          shadow="md"
          position="bottom-start"
          withinPortal={false}
          onClose={onClose}
        >
          <Menu.Target>
            <Box
              pos="fixed"
              style={{
                left: contextMenu.x,
                top: contextMenu.y,
                width: 1,
                height: 1,
              }}
            />
          </Menu.Target>
          <Menu.Dropdown>
            {contextMenu.withCard ? (
              <Box
                px="sm"
                py={6}
                maw={280}
                style={{ overflowWrap: 'anywhere' }}
              >
                <TorrentCard {...contextMenu.item} />
              </Box>
            ) : (
              <Menu.Label>
                {contextMenu.item.name.length > 40
                  ? `${contextMenu.item.name.slice(0, 40)}…`
                  : contextMenu.item.name}
              </Menu.Label>
            )}

            <Menu.Item
              leftSection={<IconInfoCircle size={14} />}
              onClick={() => {
                void navigator.clipboard.writeText(contextMenu.item.name).catch(() => {});
                onClose();
              }}
            >
              Copy name
            </Menu.Item>

            <Menu.Item
              leftSection={<IconCopy size={14} />}
              onClick={() => {
                void navigator.clipboard.writeText(contextMenu.item.id).catch(() => {});
                onClose();
              }}
            >
              Copy ID
            </Menu.Item>

            <Menu.Divider />

            {/* TODO: wire pause/resume/delete to downloads router mutations */}
            <Menu.Label>Not available yet</Menu.Label>
            <Menu.Item
              leftSection={<IconPlayerPlay size={14} />}
              color="green"
              disabled
            >
              Resume
            </Menu.Item>
            <Menu.Item
              leftSection={<IconPlayerPause size={14} />}
              color="red"
              disabled
            >
              Pause
            </Menu.Item>

            <Menu.Divider />

            <Menu.Item color="red" leftSection={<IconTrash size={14} />} disabled>
              Delete torrent
            </Menu.Item>
            <Menu.Item color="red" leftSection={<IconTrashX size={14} />} disabled>
              Delete torrent and files
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Box>
    </Portal>
  );
}
