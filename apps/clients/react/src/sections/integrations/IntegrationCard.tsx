import { useState } from 'react';
import {
  ActionIcon,
  ActionIconGroup,
  Avatar,
  Button,
  Card,
  CopyButton,
  Group,
  Modal,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconCheck,
  IconExternalLink,
  IconLink,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react';
import { integrationDefs } from '@dashboard/definitions';
import { secretRequirements } from '@dashboard/contracts';
import type {
  IntegrationOutput,
  UpsertIntegrationInput,
} from '@dashboard/contracts';

import { IntegrationEditModal } from './IntegrationEditModal';
import { integrationUrl } from './integration-url';

interface IntegrationCardProps {
  integration: IntegrationOutput;
  onSave: (input: UpsertIntegrationInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function IntegrationCard({
  integration,
  onSave,
  onDelete,
}: IntegrationCardProps) {
  const def = integrationDefs[integration.kind];
  const [editOpen, setEditOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const url = integrationUrl(integration.url, integration.port);
  // The external URL is the one this browser can reach; the other may exist only for the server.
  const openUrl = integration.externalUrl || url;

  return (
    <>
      <Card withBorder padding="md" radius="md">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
            <Avatar
              src={def.iconUrl}
              color={def.isDark ? 'white' : 'dark'}
              styles={{ root: { backgroundColor: def.color, flexShrink: 0 } }}
              size={40}
              radius="sm"
            />
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Text fw={600} size="sm" truncate>
                {integration.name}
              </Text>
            </Stack>
          </Group>
          <ActionIconGroup style={{ flexShrink: 0 }}>
            <Tooltip label="Open" withArrow>
              <ActionIcon
                component="a"
                href={openUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${integration.name}`}
                variant="subtle"
                color="gray"
              >
                <IconExternalLink size={16} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Configure" withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                onClick={() => setEditOpen(true)}
                aria-label={`Configure ${integration.name}`}
              >
                <IconPencil size={16} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          </ActionIconGroup>
        </Group>

        <CopyButton value={url} timeout={2000}>
          {({ copied, copy }) => (
            <UnstyledButton
              onClick={copy}
              style={{ display: 'block', marginTop: 8 }}
            >
              <Tooltip
                label={copied ? 'Copied' : 'Copy URL'}
                withArrow
                position="right"
              >
                <Group gap={6} wrap="nowrap">
                  {copied ? (
                    <IconCheck size={14} color="var(--mantine-color-green-6)" />
                  ) : (
                    <IconLink size={14} color="var(--mantine-color-dimmed)" />
                  )}
                  <Text size="xs" c={copied ? 'green' : 'dimmed'} truncate>
                    {url}
                  </Text>
                </Group>
              </Tooltip>
            </UnstyledButton>
          )}
        </CopyButton>

        {integration.externalUrl && (
          <Tooltip label="Open external URL" withArrow position="right">
            <UnstyledButton
              component="a"
              href={integration.externalUrl}
              target="_blank"
              rel="noreferrer"
              style={{ display: 'block', marginTop: 8 }}
            >
              <Group gap={6} wrap="nowrap">
                <IconExternalLink
                  size={13}
                  color="var(--mantine-color-blue-6)"
                />
                <Text size="xs" c="blue" truncate>
                  {integration.externalUrl}
                </Text>
              </Group>
            </UnstyledButton>
          </Tooltip>
        )}
      </Card>

      {/* Mounted only while open: closing discards what was typed, secrets included. */}
      {editOpen && (
        <IntegrationEditModal
          title={`Edit ${def.name}`}
          opened={editOpen}
          onClose={() => setEditOpen(false)}
          integration={integration}
          requiredSecrets={secretRequirements[integration.kind]}
          onSave={onSave}
          onRequestDelete={() => {
            setEditOpen(false);
            setDeleteError(null);
            setDeleteConfirm(true);
          }}
        />
      )}

      <Modal
        opened={deleteConfirm}
        onClose={deleting ? () => {} : () => setDeleteConfirm(false)}
        closeButtonProps={{ disabled: deleting }}
        title="Delete integration"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Delete{' '}
            <Text fw={600} span>
              {integration.name}
            </Text>
            ? The server also removes its task policies.
          </Text>
          {deleteError && (
            <Text size="xs" c="red">
              {deleteError}
            </Text>
          )}
          <Group justify="space-between" mt="xs">
            <Button
              size="xs"
              variant="default"
              disabled={deleting}
              onClick={() => setDeleteConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              color="red"
              leftSection={<IconTrash size={14} />}
              loading={deleting}
              onClick={() => {
                setDeleting(true);
                onDelete(integration.id)
                  .then(
                    () => setDeleteConfirm(false),
                    (error: Error) => setDeleteError(error.message),
                  )
                  .finally(() => setDeleting(false));
              }}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
