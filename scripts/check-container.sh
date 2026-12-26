#!/usr/bin/env bash
# Builds the server image and checks the container from the outside. It uses its
# own Compose project, image tag, volume and port, so it never touches a running
# installation.
set -euo pipefail
cd "$(dirname "$0")/.."

export DASHBOARD_IMAGE=dashboard-server-check
export DASHBOARD_PORT="${DASHBOARD_PORT:-3951}"
# A clean checkout has no .env file, so plant one that must not reach the image.
decoy=apps/server/.env.container-check
api="http://127.0.0.1:$DASHBOARD_PORT/trpc"
compose() { docker compose --project-name dashboard-check "$@"; }
fail() {
  echo "FAIL: $1" >&2
  exit 1
}
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --tail 100 >&2 || true; fi
  rm -f "$decoy"
  compose down --volumes --timeout 1 >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

touch "$decoy"
compose build
compose up --detach --wait --wait-timeout 90

health=$(curl --fail --silent --show-error "$api/health")
[[ "$health" == *'"status":"ok"'* ]] || fail "health answered $health"
echo 'ok: health answers and the healthcheck passes'

uid=$(compose exec -T server id -u)
[ "$uid" != 0 ] || fail 'the server runs as root'
echo "ok: the server runs as uid $uid"

mode=$(compose exec -T server stat -c '%a %U' /data)
[ "$mode" = '700 node' ] || fail "/data is '$mode'"
echo 'ok: only the server user can read the data directory'

env_files=$(compose exec -T server find /app -name '.env*' -not -path '*/node_modules/*')
[ -z "$env_files" ] || fail "the image contains $env_files"
echo 'ok: the image has no .env files'

curl --fail --silent --show-error --output /dev/null \
  --header 'content-type: application/json' \
  --data '{"id":"kept","kind":"prometheus","name":"Kept","url":"http://127.0.0.1:9"}' \
  "$api/integrations.upsert"

container=$(compose ps --quiet server)
compose stop
exit_code=$(docker inspect --format '{{.State.ExitCode}}' "$container")
[ "$exit_code" = 0 ] || fail "docker stop ended with exit code $exit_code"
logs=$(compose logs server)
[[ "$logs" == *'Shutdown complete'* ]] || fail 'the server did not close cleanly'
echo 'ok: docker stop closes the server cleanly'

compose down
compose up --detach --wait --wait-timeout 90
[ "$(compose ps --quiet server)" != "$container" ] || fail 'the container was not recreated'
integrations=$(curl --fail --silent --show-error "$api/integrations.list")
[[ "$integrations" == *'"id":"kept"'* ]] ||
  fail 'the data did not survive recreating the container'
echo 'ok: data survives recreating the container'
