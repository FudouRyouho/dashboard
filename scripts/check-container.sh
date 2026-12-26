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

mode=$(compose exec -T server stat -c '%a %U' /data/dashboard.sqlite)
[ "$mode" = '600 node' ] || fail "the database file is '$mode'"
echo 'ok: only the server user can read the database file'

published=$(compose port server 3050)
[ "$published" = "127.0.0.1:$DASHBOARD_PORT" ] || fail "the port is published on $published"
host_address=$(hostname -I | cut -d ' ' -f 1)
[ -n "$host_address" ] || fail 'the host has no network address to check'
if curl --silent --output /dev/null --max-time 5 "http://$host_address:$DASHBOARD_PORT/trpc/health"; then
  fail "the API answers on $host_address"
fi
echo 'ok: the API answers only on the loopback address of the host'

# Exits 0 when the API answers and 3 when it cannot be reached.
request_from() {
  docker run --rm --network "$1" "$DASHBOARD_IMAGE" node -e \
    'fetch(process.argv[1], { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(3))' \
    "http://$2:3050/trpc/health"
}
address=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' \
  "$(compose ps --quiet server)")
request_from dashboard-check_api server || fail 'a container in the api network cannot reach the API'
request_from dashboard-check_api "$address" || fail "the API does not answer on $address"
result=0
request_from bridge "$address" || result=$?
[ "$result" = 3 ] || fail "a container outside the api network got exit code $result"
echo 'ok: only containers in the api network reach the API'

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
