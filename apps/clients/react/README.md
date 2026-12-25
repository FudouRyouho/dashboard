# @dashboard/client-react

Cliente web del dashboard. Vite 8 + React 19 + Mantine 9.

    pnpm --filter @dashboard/client-react dev
    pnpm --filter @dashboard/client-react typecheck
    pnpm --filter @dashboard/client-react lint

## Estado

Todas las secciones cargan sus datos desde `/trpc` con el cliente de `src/api/client.ts`. En desarrollo, Vite redirige `/trpc` e `/icons` al servidor, que tiene que estar levantado.

Todavía no está conectado:

- **Integraciones:** editar y borrar solo cambian el estado local; no se guardan en el servidor.
- **Docker y descargas:** las acciones de sus menús contextuales no envían nada al servidor.
- **Indicador de integraciones:** la conectividad que muestra es simulada.

## Estructura

- `api/` — cliente HTTP de `/trpc`, con `fetch` y sin dependencias de tRPC
- `components/` — piezas compartidas entre secciones
- `shell/` — layout: header, tabs, cambio de tema
- `sections/` — una carpeta por sección del dashboard; cada una exporta solo `XxxBase` como puerta de entrada
  - `calendar/` — `CalendarBase`, `CalendarDay`, `CalendarEventList`, `calendar-colors.ts`
  - `docker/` — `DockerSectionBase`, `DockerContainerTable`, `DockerContainerRow`, `DockerContainerContextMenu`, `docker-colors.ts`, `docker-format.ts`, `types.ts`
  - `downloads/` — `DownloadsSectionBase`, `DownloadTable`, `TorrentRow`, `TorrentNameCell`, `DownloadContextMenu`, `downloads-colors.ts`, `format.ts`
  - `integrations/` — `IntegrationsBase`, `IntegrationCard`, `IntegrationEditModal`, `useIntegrationsState.ts`
  - `media-releases/` — `MediaReleasesBase`, `MediaReleaseItem`, `media-releases-colors.ts`, `OverflowBadge`, `types.ts`
  - `system-health/` — `SystemHealthBase`, `CpuMemoryRings`, `MetricRing`, `DiskUsageList`, `NetworkInterfacesList`, `SensorList`, `NetworkSummaryBar`, `health-colors.ts`, `format.ts`
- `mock/` — datos de ejemplo tipados contra `@dashboard/contracts`; las secciones ya no los muestran
- `theme.ts` — tema de Mantine

## Lo que no es obvio

- **`tsconfig.json` está aislado del de la raíz.** El `typecheck` de la raíz
  excluye `apps/clients/**`; este paquete corre el suyo. El `"exclude": []`
  no es cosmético: sin él hereda el exclude de la raíz y se excluye a sí mismo.
- **`import type` vs import normal.** Un `import type` se borra al compilar y
  Vite nunca lo ve. Si importás un _valor_ de un paquete del workspace, tiene
  que estar en `dependencies` o Vite no lo resuelve en runtime.
- **Fechas.** `renderDay` de `@mantine/dates` entrega `"YYYY-MM-DD"` (string,
  no `Date`), y `new Date("YYYY-MM-DD")` parsea como **UTC**, no local. Es el
  origen de los bugs de "un día corrido" que ya aparecieron dos veces acá.
