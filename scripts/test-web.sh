#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Serve the built workbench next to a temporary API with the archived results, and check
# what its proxy passes on and refuses. Never touches the development services.
# Usage: scripts/test-web.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 ]] || die 'Usage: scripts/test-web.sh'
cd "$root"
work=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ec-web-check-$$" COMPOSE_ENV_FILES="$work/env" API_PORT=0 WEB_PORT=0
web() { EC_API_NETWORK="${COMPOSE_PROJECT_NAME}_localhost" \
    docker compose --project-name "$COMPOSE_PROJECT_NAME-web" -f compose.web.yaml "$@"; }
cleanup() {
    local status=$?
    [[ $status == 0 ]] || { web logs --tail 40; docker compose logs --tail 20 api; } || true
    # Both projects and the volume were created by this run.
    scripts/web.sh stop >/dev/null 2>&1 || true
    docker compose down --volumes >/dev/null 2>&1 || true
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
pass() { echo "ok     $*"; }

scripts/app.sh init >/dev/null
scripts/app.sh build >/dev/null 2>&1 & building=$!
scripts/web.sh build >/dev/null 2>&1 || die 'The workbench image was not built'
wait "$building" || die 'The API image was not built'
scripts/app.sh up >/dev/null 2>&1
scripts/app.sh import-baseline >/dev/null
scripts/web.sh up >/dev/null 2>&1
address=$(web port web 8080)
[[ "$address" == 127.0.0.1:* ]] || die "The workbench is published on $address"
pass 'published on localhost only'
api=$(docker compose port api 8000)
get() { curl --silent --max-time 20 "$@"; }
status() { get --output /dev/null --write-out '%{http_code}' "$@"; }
is() { [[ "$2" == "$3" ]] || die "$1: expected $3, found $2"; pass "$1"; }

grep -q '<div id="root">' <<< "$(get "http://$address/")" || die 'The page was not served'
headers=$(get --head "http://$address/" | tr -d '\r')
grep -qi "^content-security-policy: default-src 'none'; script-src 'self'" <<< "$headers" || die 'No content security policy'
pass 'page served with a strict content security policy'
is 'workbench and API give the same runs' \
    "$(get "http://$address/api/v1/runs?limit=100" | sha256sum)" "$(get "http://$api/api/v1/runs?limit=100" | sha256sum)"

# The archived 5 degree run, whose ID is the same in every installation.
run=a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5
image=$(get "http://$address/api/v1/runs/$run/artifacts?limit=100" | python3 -c '
import json, sys
print(next(a["id"] for a in json.load(sys.stdin)["items"] if a["name"].endswith("pressure-aoa5.png")))')
is 'pressure image arrives unchanged' \
    "$(get "http://$address/api/v1/artifacts/$image/content" | sha256sum | cut -d' ' -f1)" \
    "$(sha256sum results/baseline/figures/pressure-aoa5.png | cut -d' ' -f1)"

for method in POST PUT PATCH DELETE; do
    is "$method is refused" "$(status -X "$method" -H 'Content-Type: application/json' -d '{"name":"x"}' "http://$address/api/v1/projects")" 405
done
is 'nothing was created' "$(get "http://$api/api/v1/projects" | python3 -c 'import json, sys; print(json.load(sys.stdin)["total"])')" 1
is 'another host name is refused' "$(status -H 'Host: example.com' "http://$address/api/v1/runs")" 421
is 'other API paths are not passed on' "$(status "http://$address/openapi.json")" 404
container=$(web ps --quiet web)
is 'unprivileged, read-only, no capabilities' \
    "$(docker inspect --format '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{len .Mounts}}' "$container")" \
    '101:101 true [ALL] 0'
if docker exec "$container" wget -q -T 3 -O /dev/null http://1.1.1.1/ 2>/dev/null; then die 'It can reach the internet'; fi
pass 'container cannot reach the internet'
if docker exec "$container" nslookup db >/dev/null 2>&1; then die 'It can see PostgreSQL'; fi
pass 'container cannot see PostgreSQL'

docker compose stop api >/dev/null 2>&1
grep -q '"code":"api_unreachable"' <<< "$(get "http://$address/api/v1/runs")" || die 'A missing API is not reported'
is 'the page still loads without the API' "$(status "http://$address/")" 200
docker compose start api >/dev/null 2>&1
for _ in {1..60}; do [[ "$(status "http://$address/health/ready")" != 200 ]] || break; sleep .5; done
is 'the API is found again after a restart' "$(status "http://$address/health/ready")" 200
echo 'PASS: workbench containers. No solver was run.'
