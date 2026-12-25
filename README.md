# Dashboard Personal Study Project

Este repositorio es un proyecto de estudio y aprendizaje para construir una API del dashboard local inspirada en `homarr`. El objetivo es experimentar con:

- Arquitectura monorepo con `pnpm` y paquetes compartidos
- Integraciones externas normalizadas en TypeScript
- Validación de respuestas con Zod
- API real con `tRPC` y Fastify
- Tareas programadas en segundo plano, desacopladas de las request
- Agrupación de datos por integración y manejo de fallos parciales

## Enfoque

El proyecto no está pensado como un producto final, sino como una reimplementación personal de patrones útiles de Homarr:

- Clase por servicio externo
- Normalización de datos comunes
- Integraciones y políticas persistidas en SQLite, que se aplican sin reiniciar el servidor
- Routers organizados por capacidad (`calendar`, etc.)
- Validación temprana y contratos claros
- Tareas programadas con ultimo dato conocido, separando el concepto del **estado de la tarea** y el **estado del dato**

## Estado actual

- Workspace `pnpm` con `apps/server`, `apps/clients/*` y ocho paquetes: `common`, `contracts`, `dashboard-core` (publicado como `@dashboard/core`), `db`, `definitions`, `integrations`, `tasks` y `testing-utils`
- `@dashboard/contracts` es la base: schemas de Zod y tipos que cruzan el límite servidor ↔ cliente. No depende de ningún otro paquete del workspace
- `@dashboard/server` expone un router tRPC con:
  - `health`
  - `calendar.getEvents` — devuelve el último snapshot en memoria más el estado de la última corrida; ya no llama a la integración dentro del request
  - `mediaReleases.getLatest` — mismo patrón snapshot+runlog para lanzamientos
  - `integrations.list`, `integrations.get`, `integrations.upsert`, `integrations.delete` — CRUD de instancias
  - `integrations.runtimeStatus`, `integrations.retryRuntime` — estado y reintento de la aplicación de cambios en ejecución
  - `policies.listByIntegration`, `policies.get`, `policies.upsert`, `policies.delete` — gestión de políticas de tareas
  - `downloads.getAllJobs`, `downloads.getJobs`, `downloads.pauseQueue`, `downloads.pauseItem`, `downloads.resumeQueue`, `downloads.resumeItem`, `downloads.deleteItem` — control de clientes de descarga
  - `systemHealth.getAllMetrics`, `systemHealth.getMetrics` — métricas de sistema vía Prometheus
  - `docker.getContainers`, `docker.getContainerList`, `docker.getContainerLogs`, `docker.getContainerStats`, `docker.getSystemStats` — consulta de contenedores
  - `docker.startAll`, `docker.stopAll`, `docker.restartAll`, `docker.removeAll` — acciones sobre contenedores
- `@dashboard/db` persiste en SQLite las integraciones, las políticas, los snapshots y las corridas de tareas: tablas `integration_instances`, `task_policies`, `task_snapshots` y `task_runs`
- `@dashboard/tasks` es el motor de tareas programadas: timers, techo de concurrencia, cancelación y cooldown tras fallos seguidos
- `@dashboard/integrations` contiene:
  - las integraciones de Sonarr, Radarr, Jellyfin, Docker, Prometheus, qBittorrent y Prowlarr
  - los schemas de Zod de las respuestas externas
  - clasificación de errores a un motivo estable (`unauthorized`, `forbidden`, `unreachable`, `timeout`, `invalid-response`, `unknown`)
- `@dashboard/definitions` contiene:
  - definiciones de servicios externos
  - íconos estáticos en `icons/` que el servidor sirve en `/icons/{name}.svg`
- `apps/clients/react` contiene:
  - las secciones del dashboard, que cargan sus datos desde `/trpc`
  - acciones todavía sin conectar: editar o borrar integraciones solo cambia el estado local, y los menús de Docker y descargas no envían nada al servidor
  - un piloto del indicador de integraciones con conectividad simulada
- tRPC usa JSON estándar, sin transformador; las fechas viajan como texto ISO (ver [decisión 1](docs/decisions.md#1-trpc-y-transporte-de-datos))
- Se valida la respuesta de la integración antes de mapearla al contrato de calendario
- Hay tests con `vitest` en las apps y en los paquetes, salvo `definitions` y `testing-utils` (ver [`docs/TESTING.md`](docs/TESTING.md))
- La política de versiones, releases y milestones está en [`docs/versioning.md`](docs/versioning.md)
- El servidor se despliega con Docker Compose (ver [`docs/deployment.md`](docs/deployment.md))

## Estructura

- [`apps/server/`](apps/server/README.md)
  - `src/config.ts` — host, puerto y ruta de la base, validados con Zod al arranque
  - `src/bootstrap/integrations.ts` — instancia una integración por fila de `integration_instances`
  - `src/runtime/runtime-manager.ts` — aplica los cambios de integraciones y políticas sin reiniciar
  - `src/tasks/` — qué tarea se arma para cada integración y cómo se lee su resultado
  - `src/trpc.ts` — contexto y procedimiento base de tRPC
  - `src/routers/` — un router por capacidad
  - `src/index.ts` — router raíz
- [`apps/clients/*`](apps/clients/README.md)
  - [`apps/clients/react/`](apps/clients/react/README.md)
    - `mantine` como base de componentes, temas y paletas.
- [`packages/contracts/`](packages/contracts/README.md)
  - la forma de los datos: calendario, `ResultStatus`, kinds
  - lectura derivada del estado (`dataViewOf`, `inRange`)
- [`packages/tasks/`](packages/tasks/README.md)
  - motor de tareas programadas, sin dominio: no sabe qué es una integración
  - almacén de snapshots y bitácora de corridas
- [`packages/integrations/`](packages/integrations/README.md)
  - base de integraciones y capacidades
  - una carpeta por servicio externo
- [`packages/definitions/`](packages/definitions/README.md)
  - catálogos del dominio (kind → nombre, ícono)
  - íconos estáticos `.svg` servidos desde el servidor
- `packages/common/`
  - helpers sin dominio utilizados por el `apps/server/` o `packages/integrations/`
- `packages/dashboard-core/`
  - lógica de presentación sin framework, compartida entre clientes: calendario y formatos
- [`packages/db/`](packages/db/README.md)
  - conexión SQLite, migraciones, esquemas y consultas
- [`packages/testing-utils/`](packages/testing-utils/README.md)
  - fábricas, datos de prueba y handlers de MSW

## Próximos pasos

El trabajo pendiente se sigue en los [milestones](https://github.com/FudouRyouho/dashboard/milestones) y los [issues](https://github.com/FudouRyouho/dashboard/issues) de GitHub, según la [política de versiones](docs/versioning.md#milestones).

## Cruce de dependencias

Quién depende de cada paquete, según los `package.json`. `(dev)` indica que solo se usa en los tests.

    contracts     ←  core, db, definitions, integrations, testing-utils, server, client-react
    common        ←  integrations, server
    db            ←  tasks, server
    integrations  ←  testing-utils, server
    tasks         ←  server
    definitions   ←  server, client-react
    core          ←  client-react
    testing-utils ←  integrations (dev), server (dev)

## Desarrollo

> [!TIP]
> usar --filter @dashboard/{package-name} para instalar paquetes standalone:

```bash
pnpm add <pkg> --filter <workspace> # Ejemplo: `pnpm add react-dom --filter @dashboard/client-react`
```

> [!TIP]
> `apps/server/.env` es opcional: host, puerto y ruta de la base tienen valores por defecto. Para cambiarlos, copiar `apps/server/.env.example`.

> [!IMPORTANT]
> el monorepo resuelve los paquetes de forma automática con pnpm en el workspace, utilizar los comandos a continuación para cada paquete.

### `apps/server/`

```bash
pnpm --filter @dashboard/server dev
pnpm --filter @dashboard/server smoke   # smoke test de punta a punta; necesita el servidor levantado
```

### `apps/clients/react`

```bash
pnpm --filter @dashboard/client-react lint # eslint configurado para react-ts extendiendo la configuración raíz (eslint.config.mjs)
pnpm --filter @dashboard/client-react dev
```

> [!NOTE]
> install en la raíz para todos los paquetes, `typecheck` está configurado excluyendo `apps/clients/**`, el cliente tiene el suyo propio.

```bash
pnpm install
pnpm typecheck
pnpm test          # vitest sobre los paquetes, el servidor, el cliente React y scripts/
pnpm lint
pnpm format
pnpm format:check
```

> [!WARNING]
> `pnpm format:check` todavía falla sobre el repositorio completo. La CI exige `pnpm lint`, que no revisa los archivos `*.test.*`.

> [!NOTE]
> `pnpm test` excluye los tests que necesitan un servicio levantado, como `apps/server/src/trpc-client.test.ts` y `apps/server/src/scripts/trpc-error-smoke.test.ts`. La lista está en `vitest.config.ts`.

## Notas

El proyecto está inspirado en Homarr, pero está diseñado como un backend y frontend de uso personal y experimental, no como una plataforma multiusuario ni una réplica completa.

> El "frontend" se planea multiples paquetes con React, Vue, Svelte entre otros (sin cerrar de forma completa.)
