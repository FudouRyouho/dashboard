# Deployment

## Overview

The server runs in Docker, from the [`compose.yaml`](../compose.yaml) at the repository root. SQLite lives in the `data` volume, outside the container, so updating or recreating the container keeps the configuration and history.

The port is published only on the host itself, at `127.0.0.1:3050`. The API has no authentication, and the integration credentials are stored unencrypted: do not publish it on another address. [Decision 12](decisions.md#12-api-access) explains why and when to review it.

Requirements:

- Git and Docker Engine 28 or later, with the Compose plugin. In older versions, [other machines on the same network can reach ports published on `127.0.0.1`](https://docs.docker.com/engine/network/port-publishing/).
- A Docker daemon that is not reachable from the network without authentication. Whoever controls it can read the database, whatever its permissions.

The host does not need Node.js or pnpm.

Run every command from the repository root.

## Install

In a clone of the repository, check out the release tag to install, then:

```bash
docker compose up --detach --build --wait
curl http://127.0.0.1:3050/trpc/health
```

`--wait` returns when the healthcheck passes. The container restarts by itself after a failure or a reboot, unless it was stopped by hand.

To use another host port, put `DASHBOARD_PORT=<port>` in a `.env` file next to `compose.yaml`, and use that port in the `curl` command.

Integrations use addresses as seen from the container: `127.0.0.1` is the container itself, not the host. For a service on the host, use the host's network address.

## Check the isolation

While the server answers on the host, this request from another machine on the network must fail. If you changed the port, use yours:

```bash
curl --max-time 5 http://<host address>:3050/trpc/health
```

## Read Docker

The Docker integration needs the Docker API. Do not expose that API on the network: whoever reaches it controls the host. The optional `docker-proxy` service reads the local socket instead and forwards only what the dashboard reads: the lists of containers, images, networks and volumes, the logs and statistics of a container, and the system information.

1. Put `COMPOSE_PROFILES=docker` in the `.env` file next to `compose.yaml`.
2. Run `docker compose up --detach --build --wait`.
3. Add a Docker integration with the URL `http://docker-proxy:2375`.

Starting, stopping, restarting and removing containers is refused with a `forbidden` error. [Decision 13](decisions.md#13-docker-proxy) explains the limits.

To disable it, run `docker compose rm --stop --force docker-proxy` and then remove the line from `.env`.

## Update

[Back up](#back-up) first: a new version can migrate the database, and an older version may not read the result.

```bash
git fetch --tags
git checkout <tag>
docker compose up --detach --build --wait
```

## Operate

```bash
docker compose ps              # state and health
docker compose logs --follow server
docker compose stop            # closes tasks and SQLite before exiting
docker compose start
```

`docker compose down` removes the container and keeps the data. `docker compose down --volumes` also deletes the database.

## Back up

Copy the file with the server stopped, so the copy is complete. It contains credentials: keep it private.

```bash
(
  umask 077
  mkdir -p backups
  docker compose stop
  docker compose cp server:/data/dashboard.sqlite "backups/dashboard-$(date +%Y%m%d-%H%M%S).sqlite"
  docker compose start
)
```

## Restore

This replaces the current database. The copied file belongs to root, so its owner has to be restored.

```bash
docker compose stop
docker compose cp backups/<file> server:/data/dashboard.sqlite
docker compose run --rm --no-deps --user root server chown node:node /data/dashboard.sqlite
docker compose up --detach --wait
```

## Check the image

[`scripts/check-container.sh`](../scripts/check-container.sh) builds the image and checks startup, permissions, network isolation, the Docker proxy, shutdown and persistence. CI runs it on every pull request. It uses its own project, image tags, volume and port, so it does not touch a running installation.

## Adding a web client

Add its container as another service in `compose.yaml` and join it to the `api` network. It reaches the API at `http://server:3050`, without publishing the API port. Only containers that need the API join that network.

Whoever reaches the client reaches the API through it. Before publishing a client outside the host, review [decision 12](decisions.md#12-api-access).

## See Also

- [Architecture](architecture.md)
- [Server](../apps/server/README.md)
- [Versioning](versioning.md)
