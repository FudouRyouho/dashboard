#!/usr/bin/env bash
# Builds the server image and checks the container from the outside. It uses its
# own Compose project, image tags, volume and port, so it never touches a running
# installation.
set -euo pipefail
cd "$(dirname "$0")/.."

export DASHBOARD_IMAGE=dashboard-server-check
export DASHBOARD_DOCKER_PROXY_IMAGE=dashboard-docker-proxy-check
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
address=$(docker inspect --format '{{(index .NetworkSettings.Networks "dashboard-check_api").IPAddress}}' \
  "$(compose ps --quiet server)")
request_from dashboard-check_api server || fail 'a container in the api network cannot reach the API'
request_from dashboard-check_api "$address" || fail "the API does not answer on $address"
result=0
request_from bridge "$address" || result=$?
[ "$result" = 3 ] || fail "a container outside the api network got exit code $result"
echo 'ok: only containers in the api network reach the API'

running=$(docker ps --filter label=com.docker.compose.project=dashboard-check \
  --format '{{.Label "com.docker.compose.service"}}')
[ "$running" = server ] || fail "without profiles, the running services are: $running"
export COMPOSE_PROFILES=docker
compose up --detach --build --wait --wait-timeout 90
server=$(compose ps --quiet server)

# Prints the status of a request from the server to the Docker proxy, or the
# connection error. It uses node:http with a raw path, because fetch would normalize the encoded ones.
docker_status() {
  compose exec -T server node -e '
    const [method, path] = process.argv.slice(1);
    require("node:http")
      .request(
        { host: "docker-proxy", port: 2375, method, path, signal: AbortSignal.timeout(10_000) },
        (res) => {
          console.log(res.statusCode);
          process.exit(0);
        },
      )
      .on("error", (err) => {
        console.log(err.code ?? err.name);
        process.exit(0);
      })
      .end();' "$1" "$2" </dev/null
}
expect_docker() {
  status=$(docker_status "$2" "$3")
  [ "$status" = "$1" ] || fail "$2 $3 through the Docker proxy answered $status, not $1"
}
for path in '/containers/json?all=true' /images/json /networks /volumes /info \
  "/containers/$server/logs?stdout=true&tail=1" "/containers/$server/stats?stream=false"; do
  expect_docker 200 GET "$path"
done
echo 'ok: the Docker proxy forwards what the dashboard reads'

for path in / /version /secrets "/containers/$server/json" "/containers/$server/export" \
  "/containers/$server/archive?path=/data" "/v1.44/containers/$server/json" \
  "/containers/$server/logs/../json" "/containers/$server/logs%2f..%2fjson" \
  "/containers/$server%2fjson%3f/logs"; do
  expect_docker 403 GET "$path"
done
expect_docker 403 POST "/containers/$server/stop"
expect_docker 403 POST /containers/json
expect_docker 403 DELETE "/containers/$server"
expect_docker 403 DELETE "/containers/$server/logs"
expect_docker 403 POST /containers/create
echo 'ok: the Docker proxy refuses everything else'

proxy=$(compose ps --quiet docker-proxy)
[ -z "$(docker port "$proxy")" ] || fail 'the Docker proxy publishes a port'
proxy_address=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$proxy")
result=0
docker run --rm --network dashboard-check_api "$DASHBOARD_IMAGE" node -e \
  'fetch(process.argv[1], { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(3))' \
  "http://$proxy_address:2375/info" || result=$?
[ "$result" = 3 ] || fail "a container in the api network got exit code $result from the Docker proxy"
echo 'ok: only the server reaches the Docker proxy'

curl --fail --silent --show-error --output /dev/null \
  --header 'content-type: application/json' \
  --data '{"id":"docker","kind":"docker","name":"Docker","url":"http://docker-proxy:2375"}' \
  "$api/integrations.upsert"
containers=$(curl --fail --silent --show-error --get \
  --data-urlencode 'input={"integrationId":"docker"}' "$api/docker.getContainerList")
[[ "$containers" == *"$server"* ]] || fail 'the Docker integration does not list the server container'
echo 'ok: the Docker integration works through the proxy'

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
