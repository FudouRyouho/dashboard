import { Box, Group, Stack, Text, Tooltip } from '@mantine/core';
import type { ResultStatus } from '@dashboard/contracts';

/**
 * PLACEHOLDER — no conecta al server, sirve para ver cómo queda el header de
 * sección y qué data le falta a cada mock.
 *
 * Una fila por sección:
 *   {snapshot} SectionName {status} integration1 {status} integration2 ...
 *
 * El tooltip del snapshot de la sección muestra el estado del snapshot; el
 * tooltip de cada integración muestra su propio "ping" (conectado/inaccesible).
 * HOY el server no envía el ping por integración, así que es mock: se acomoda
 * cuando el server lo envíe.
 */

const NO_DATA = '#94a3b8';
const HAS_DATA = '#2f9e44';
const statusDotColor = (status: ResultStatus): string =>
  status.data === null ? NO_DATA : HAS_DATA;

/**
 * Tooltip text for a snapshot status. `ResultStatus` is facts, not a verdict
 * (contracts/src/result.ts): `data` is null until a snapshot exists, so the
 * tooltip says "no snapshot" when there is none and shows the obtainedAt
 * when there is one. A failed latest attempt over stale data still has data.
 */
function snapshotTooltip(status: ResultStatus): string {
  if (status.data === null) {
    const reason = status.attempt?.outcome === 'failure' ? status.attempt.reason : '';
    return reason ? `Sin snapshot · ${reason}` : 'Sin snapshot';
  }
  const attempt = status.attempt?.outcome === 'failure'
    ? ` · fallo (${status.attempt.reason})`
    : '';
  return `Snapshot: ${status.data.obtainedAt}${attempt}`;
}

/** Un dot + texto con tooltip del estado. */
function Dot({ status, label, tooltip }: { status: ResultStatus; label: string; tooltip: string }) {
  return (
    <Tooltip label={tooltip} withArrow>
      <Group gap={6} wrap="nowrap" style={{ cursor: 'help' }}>
        <Box
          w={8}
          h={8}
          style={{ backgroundColor: statusDotColor(status), borderRadius: 999 }}
        />
        <Text size="xs">{label}</Text>
      </Group>
    </Tooltip>
  );
}

/** Una integración de la sección, con su estado de conexión. */
export interface IndicatorIntegration {
  id: string;
  name: string;
  status: ResultStatus;
  /** Ping de la integración (conectado/inaccesible). Mock: el server no lo envía hoy. */
  ping?: string;
}

/** Una sección: estado de su snapshot + las integraciones que agrupa. */
export interface IndicatorGroup {
  id: string;
  name: string;
  snapshotStatus: ResultStatus;
  integrations: IndicatorIntegration[];
}

interface IntegrationIndicatorProps {
  groups: IndicatorGroup[];
}

export function IntegrationIndicator({ groups }: IntegrationIndicatorProps) {
  return (
    <Stack gap={6}>
      {groups.map((section) => (
        <Group key={section.id} gap={10} wrap="wrap">
          <Dot
            status={section.snapshotStatus}
            label={section.name}
            tooltip={snapshotTooltip(section.snapshotStatus)}
          />
          {section.integrations.map((source) => (
            <Dot
              key={source.id}
              status={source.status}
              label={source.name}
              tooltip={source.ping ?? snapshotTooltip(source.status)}
            />
          ))}
        </Group>
      ))}
    </Stack>
  );
}
