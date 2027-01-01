/**
 * Section: Integrations (panel de integraciones configuradas)
 *
 * Public entry of the folder (convention C1): MainBody imports only this file.
 *
 * Adds, edits and deletes integrations through the server.
 *
 * Security rule: credentials (apiKey/username/password) are NEVER rendered —
 * only their presence ("API key set" / "Credentials set").
 */
import { useState } from 'react';
import {
  ActionIcon,
  Badge,
  Card,
  Group,
  Menu,
  SimpleGrid,
  Text,
} from '@mantine/core';
import { IconFilter, IconPlus, IconPlugX } from '@tabler/icons-react';
import { integrationDefs } from '@dashboard/definitions';
import { integrationKinds, secretRequirements } from '@dashboard/contracts';

import type { IntegrationOutput } from '@dashboard/contracts';
import { EmptyState } from '../../components/EmptyState';

import { IntegrationCard } from './IntegrationCard';
import {
  IntegrationEditModal,
  type IntegrationDraft,
} from './IntegrationEditModal';
import { useIntegrationsState } from './useIntegrationsState';

function newDraft(kind: IntegrationOutput['kind']): IntegrationDraft {
  return {
    id: `${kind}-${Date.now().toString(36)}`,
    kind,
    name: integrationDefs[kind].name,
    url: '',
    externalUrl: null,
    port: null,
  };
}

interface IntegrationsBaseProps {
  integrations: IntegrationOutput[];
  error?: { message: string; reason?: string } | null;
}

export function IntegrationsBase({
  integrations,
  error,
}: IntegrationsBaseProps) {
  const { rows, upsert, remove } = useIntegrationsState(integrations);

  const [kindFilter, setKindFilter] = useState<
    IntegrationOutput['kind'] | null
  >(null);
  const kinds = [...new Set(rows.map((i) => i.kind))].sort();
  const [draft, setDraft] = useState<IntegrationDraft | null>(null);
  const visible = kindFilter ? rows.filter((i) => i.kind === kindFilter) : rows;

  return (
    <Card withBorder padding="md" radius="md">
      <Group justify="space-between" wrap="nowrap">
        <Group gap="xs" wrap="nowrap">
          <IconPlugX size={18} color="var(--mantine-color-dimmed)" />
          <Text fw={600}>Integrations</Text>
          <Badge size="xs" variant="light" color="gray">
            {visible.length}
          </Badge>
        </Group>
        <Group gap={4} wrap="nowrap">
          <Menu shadow="md" width={180} closeOnItemClick>
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Add integration"
              >
                <IconPlus size={16} stroke={1.5} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {integrationKinds.map((kind) => (
                <Menu.Item key={kind} onClick={() => setDraft(newDraft(kind))}>
                  {integrationDefs[kind].name}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
          <Menu shadow="md" width={180} closeOnItemClick>
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Filter by kind"
              >
                <IconFilter size={16} stroke={1.5} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                onClick={() => setKindFilter(null)}
                variant={kindFilter === null ? 'filled' : 'subtle'}
              >
                All kinds
              </Menu.Item>
              <Menu.Divider />
              {kinds.map((kind) => (
                <Menu.Item
                  key={kind}
                  onClick={() => setKindFilter(kind)}
                  variant={kindFilter === kind ? 'filled' : 'subtle'}
                >
                  {integrationDefs[kind].name}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>

      {visible.length === 0 ? (
        <EmptyState icon={<IconPlugX size={36} />} error={error} />
      ) : (
        <SimpleGrid
          mt="md"
          cols={{ base: 1, sm: 2, lg: 3 }}
          spacing="md"
          verticalSpacing="md"
        >
          {visible.map((integration) => (
            <IntegrationCard
              key={integration.id}
              integration={integration}
              onSave={upsert}
              onDelete={remove}
            />
          ))}
        </SimpleGrid>
      )}
      {draft && (
        <IntegrationEditModal
          key={draft.id}
          title={`Add ${integrationDefs[draft.kind].name}`}
          opened
          onClose={() => setDraft(null)}
          integration={draft}
          requiredSecrets={secretRequirements[draft.kind]}
          onSave={upsert}
        />
      )}
    </Card>
  );
}
