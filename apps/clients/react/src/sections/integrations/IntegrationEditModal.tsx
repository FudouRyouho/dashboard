/** Form that adds or edits an integration. The server never returns secrets and replaces them on
 * every save, so the stored ones stay locked until the user decides to type them again. */
import { useState } from 'react';
import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { IconTrash } from '@tabler/icons-react';
import { upsertIntegrationInputSchema } from '@dashboard/contracts';
import type {
  IntegrationKind,
  SecretRequirement,
  UpsertIntegrationInput,
} from '@dashboard/contracts';

/** What the form starts from: a stored integration or a new, unsaved one. */
export interface IntegrationDraft {
  id: string;
  kind: IntegrationKind;
  name: string;
  url: string;
  externalUrl: string | null;
  port: number | null;
}

interface IntegrationEditModalProps {
  title: string;
  opened: boolean;
  onClose: () => void;
  integration: IntegrationDraft;
  requiredSecrets: SecretRequirement[];
  onSave: (input: UpsertIntegrationInput) => Promise<void>;
  /** Absent for an integration that is not stored yet. */
  onRequestDelete?: () => void;
}

export function IntegrationEditModal({
  title,
  opened,
  onClose,
  integration,
  requiredSecrets,
  onSave,
  onRequestDelete,
}: IntegrationEditModalProps) {
  const [name, setName] = useState(integration.name);
  const [url, setUrl] = useState(integration.url);
  const [port, setPort] = useState(
    integration.port !== null ? String(integration.port) : '',
  );
  const [externalUrl, setExternalUrl] = useState(integration.externalUrl ?? '');
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  // Only a stored integration can be deleted, and only that one has secrets to protect.
  const locked = onRequestDelete !== undefined && requiredSecrets.length > 0 && !unlocked;

  const commit = async () => {
    const payload = {
      id: integration.id,
      kind: integration.kind,
      name: name.trim(),
      url: url.trim(),
      ...(externalUrl.trim() === '' ? {} : { externalUrl: externalUrl.trim() }),
      ...(port.trim() === '' ? {} : { port: Number(port) }),
      ...secrets,
    };
    const result = upsertIntegrationInputSchema.safeParse(payload);
    if (!result.success) {
      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        const key = String(issue.path[0] ?? '');
        errors[key] = errors[key] ?? issue.message;
      }
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setSaveError(null);
    setSaving(true);
    try {
      await onSave(result.data);
      setSecrets({});
      onClose();
    } catch (error) {
      setSaveError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    // Closing mid-save would unmount the only place a failure can be shown.
    <Modal
      opened={opened}
      onClose={saving ? () => {} : onClose}
      closeButtonProps={{ disabled: saving }}
      title={title}
      centered
    >
      <Stack gap="md">
        <TextInput
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={fieldErrors.name}
        />
        <TextInput
          label="URL"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          error={fieldErrors.url}
        />
        <TextInput
          label="Port"
          value={port}
          onChange={(e) => setPort(e.target.value)}
          placeholder="optional"
          error={fieldErrors.port}
        />
        <TextInput
          label="External URL"
          value={externalUrl}
          onChange={(e) => setExternalUrl(e.target.value)}
          placeholder="optional"
          error={fieldErrors.externalUrl}
        />
        {requiredSecrets.length > 0 && (
          <Stack gap={4}>
            <Text size="xs" c="dimmed" fw={600}>
              Secrets
            </Text>
            {requiredSecrets.map((secret) => (
              <TextInput
                key={secret.kind}
                label={secret.kind}
                value={secrets[secret.kind] ?? ''}
                onChange={(e) =>
                  setSecrets((s) => ({ ...s, [secret.kind]: e.target.value }))
                }
                placeholder={locked ? 'stored on the server' : 'required to save'}
                type={secret.kind === 'username' ? 'text' : 'password'}
                disabled={locked}
                // Browsers fill saved logins into these fields, and a save would store them.
                autoComplete={secret.kind === 'username' ? 'off' : 'new-password'}
                data-1p-ignore
                data-lpignore="true"
                error={fieldErrors[secret.kind]}
              />
            ))}
            <Text size="xs" c="dimmed">
              {locked
                ? 'Saving replaces the secrets, so changes need them typed again.'
                : 'Secrets are stored on the server and never shown again.'}
            </Text>
            {locked && (
              <Button size="xs" variant="default" onClick={() => setUnlocked(true)}>
                Change secrets
              </Button>
            )}
          </Stack>
        )}
        {saveError && (
          <Text size="xs" c="red">
            {saveError}
          </Text>
        )}
        <Group justify="space-between" mt="xs">
          {onRequestDelete ? (
            <Button
              size="xs"
              variant="subtle"
              color="red"
              leftSection={<IconTrash size={14} />}
              disabled={saving}
              onClick={onRequestDelete}
            >
              Delete
            </Button>
          ) : (
            <span />
          )}
          <Button size="xs" loading={saving} disabled={locked} onClick={() => void commit()}>
            {onRequestDelete ? 'Save changes' : 'Add'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
