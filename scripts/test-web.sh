#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Serve the built workbench next to a temporary API with the archived results, and check
# what its proxy passes on and refuses. The proxies of nginx and of the development server
# are also checked against a stand-in for the API that records every request it receives.
# Never touches the development services.
# Usage: scripts/test-web.sh [proxies]   proxies: only the checks with the stand-in
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 || "$*" == proxies ]] || die 'Usage: scripts/test-web.sh [proxies]'
cd "$root"
work=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ec-web-check-$$" COMPOSE_ENV_FILES="$work/env" API_PORT=0 WEB_PORT=0
web() { EC_API_NETWORK="${COMPOSE_PROJECT_NAME}_localhost" \
    docker compose --project-name "$COMPOSE_PROJECT_NAME-web" -f compose.web.yaml "$@"; }
# A second copy of the workbench services, on a network where the stand-in is called "api".
lab="$COMPOSE_PROJECT_NAME-proxies"
lab() { EC_API_NETWORK=$lab WEB_DEV_PORT=0 \
    docker compose --project-name "$lab" -f compose.web.yaml --profile dev "$@"; }
cleanup() {
    local status=$?
    [[ -z "${checking:-}" ]] || wait "$checking" || true  # It may still be starting containers.
    [[ $status == 0 ]] || { lab logs --tail 20; web logs --tail 40; docker compose logs --tail 20 api; } || true
    # The projects, the network, the stand-in and the volume were created by this run.
    lab down >/dev/null 2>&1 || true
    docker rm --force "$lab-api" >/dev/null 2>&1 || true
    docker network rm "$lab" >/dev/null 2>&1 || true
    scripts/web.sh stop >/dev/null 2>&1 || true
    docker compose down --volumes >/dev/null 2>&1 || true
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
pass() { echo "ok     $*"; }
is() { [[ "$2" == "$3" ]] || die "$1: expected $3, found $2"; pass "$1"; }

# --- Both proxies, with a stand-in for the API ---

# Answers everything, so only the proxy can refuse, and writes one line per request.
# shellcheck disable=SC2016
recorder='require("node:http").createServer((request, response) => {
  let body = "";
  request.on("data", (data) => { body += data; }).on("end", () => {
    const { host, "x-check": check = "-" } = request.headers;
    console.log(`[${check}] ${request.method} ${request.url} host=${host} body=${body}`);
    response.setHeader("Content-Type", "application/json").end("{}");
  });
}).listen(8000)'

# send METHOD TARGET [curl arguments]: send TARGET exactly as written, print the status.
send() {
    local how=(--request "$1"); [[ "$1" != HEAD ]] || how=(--head)
    curl --silent --max-time 20 --output /dev/null --write-out '%{http_code}' "${how[@]}" \
        --request-target "$2" "${@:3}" "http://$address/" || true
}
# received: what the stand-in recorded since the last call. A final request of its own marks
# the end, so a record that is still on its way cannot be missed.
mark=0
received() {
    local log="$work/received" previous="[mark-$mark] " next="[mark-$((++mark))] "
    send GET /api/v1/mark -H "X-Check: mark-$mark" >/dev/null
    for _ in {1..100}; do
        docker logs "$lab-api" > "$log" 2>&1
        ! grep -qF "$next" "$log" || break
        sleep .1
    done
    grep -qF "$next" "$log" || die "$proxy: the stand-in recorded nothing"
    records=$(awk -v from="$previous" -v to="$next" \
        'index($0, to) == 1 { exit } on || from == "[mark-0] " { print } index($0, from) == 1 { on = 1 }' "$log")
}
# passes_on LABEL RECORD METHOD TARGET [curl arguments]
passes_on() {
    local code; code=$(send "${@:3}")
    received
    [[ "$code" == 200 && "$records" == "[-] $2" ]] || wrong "$1: status $code, received: ${records:-nothing}"
}
# refuses STATUSES METHOD TARGET [curl arguments]: note a wrong status. nothing_received
# then checks the whole group.
refuses() {
    local code label="$2 $3 ${*:4}"
    code=$(send "${@:2}" -H "X-Check: $label")
    sent=$((sent + 1))
    [[ "$code" =~ ^($1)$ ]] || wrong "$label: expected $1, found $code"
}
nothing_received() {
    received
    [[ -z "$records" ]] || wrong "$1, but received:"$'\n'"$records"
    [[ $bad != 0 ]] || pass "$proxy: $1 ($sent requests)"
    sent=0
}
wrong() { echo "FAILED $proxy: $*"; bad=1; }

check_proxy() { # check_proxy NAME ADDRESS
    proxy=$1 address=$2 sent=0
    local json=(-H 'Content-Type: application/json' -d '{"name":"x"}') compare=/api/v1/comparisons
    local pair='{"reference_run_id":"a","other_run_id":"b"}'
    received

    passes_on 'GET' 'GET /api/v1/runs?limit=1 host=localhost body=' GET '/api/v1/runs?limit=1'
    passes_on 'HEAD' 'HEAD /api/v1/runs host=localhost body=' HEAD /api/v1/runs
    passes_on 'readiness' 'GET /health/ready host=localhost body=' GET /health/ready
    passes_on 'localhost' 'GET /api/v1/runs host=localhost body=' GET /api/v1/runs -H 'Host: localhost:8080'
    [[ $bad != 0 ]] || pass "$proxy: passes on GET and HEAD, as localhost"

    # The one exception to reading. The body has to arrive unchanged.
    passes_on 'comparison' "POST /api/v1/comparisons host=localhost body=$pair" POST "$compare" \
        -H 'Content-Type: application/json' -d "$pair"
    [[ $bad != 0 ]] || pass "$proxy: passes on a comparison, as localhost"

    # The other server answers these itself, so only the record counts.
    for target in / /openapi.json /docs /health/live /health/readyz /api/v1 /api/v1x/runs /API/v1/runs \
        /api/v1/../../openapi.json /api/v1/%2e%2e/%2e%2e/openapi.json; do refuses '...' GET "$target"; done
    nothing_received 'other paths are not passed on'

    # 403 is the development server's own answer to a foreign name, 400 to a malformed request.
    for host in example.com localhost.example.com example.localhost localhost.. 127.0.0.2 192.0.2.1 0.0.0.0 '[::1]' \
        '[::1]:8080' 'localhost:x' 'localhost@example.com' 'file:x' 'x-extension:y' '127.1'; do
        refuses '421|403|400' GET /api/v1/runs -H "Host: $host"
    done
    refuses '421|403|400' GET /api/v1/runs -H 'Host;'
    refuses '421|403|400' GET /api/v1/runs --http1.0 -H 'Host:'
    refuses '...' GET http://localhost/api/v1/runs -H 'Host: example.com'
    for host in example.com example.localhost 192.0.2.1 '[::1]'; do
        refuses '421|403' POST "$compare" -H "Host: $host" "${json[@]}"
    done
    refuses '421|403|400' POST "$compare" --http1.0 -H 'Host:' "${json[@]}"
    nothing_received 'only localhost is accepted as the host name'

    for method in POST PUT PATCH DELETE OPTIONS PROPFIND; do refuses 405 "$method" /api/v1/projects "${json[@]}"; done
    for method in PUT PATCH DELETE OPTIONS PROPFIND; do refuses 405 "$method" "$compare" "${json[@]}"; done
    refuses 405 OPTIONS "$compare" -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: POST'
    for target in projects cases "cases/$run/revisions" proposals "proposals/$run/approve" executions \
        "executions/$run/authorise" "executions/$run/queue" runs; do refuses 405 POST "/api/v1/$target" "${json[@]}"; done
    nothing_received 'every other write is refused'

    # Anything but the literal path, even if a server would resolve it to the same endpoint.
    for target in "$compare/" "$compare//" "$compare?" "$compare?x=1" "$compare/x" "$compare/../comparisons" \
        "$compare/." "$compare/../projects" "$compare.json" "$compare;x" "$compare,$compare" "$compare#" "$compare#x" \
        "$compare%20" "$compare%00" "$compare%0a" "$compare%2f" "$compare%3f" "$compare%3Fx=1" "$compare%23" "$compare\\" \
        "${compare}x" "${compare%s}" /api/v1/%63omparisons /api/v1/comparison%73 /api%2fv1%2fcomparisons \
        /%61pi/v1/comparisons /api/v1/%2563omparisons "/$compare" /api//v1/comparisons /api/v1//comparisons \
        /api/v1/./comparisons /api/./v1/comparisons /x/../api/v1/comparisons /api/v1/runs/../comparisons \
        /api/v1/runs/%2e%2e/comparisons /api/v1/runs/..%2fcomparisons '/api\v1\comparisons' '/api/v1\comparisons' \
        /api/v1/Comparisons /API/v1/comparisons /API/V1/COMPARISONS /comparisons /v1/comparisons \
        "http://localhost$compare" "http://example.com$compare" "http:$compare" "${compare#/}" '*' /health/ready /; do
        refuses '400|404|405|421' POST "$target" "${json[@]}"
    done
    nothing_received 'a comparison is accepted on its exact path only'
}

# The archived 5 degree run, whose ID is the same in every installation.
run=a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5

check_proxies() {
    bad=0
    docker network create --opt com.docker.network.bridge.enable_ip_masquerade=false "$lab" >/dev/null
    docker run --detach --name "$lab-api" --network "$lab" --network-alias api --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user 10001:10001 --init \
        "engineering-copilot/web-dev:${WEB_IMAGE_TAG:-dev}" node -e "$recorder" >/dev/null
    lab up --detach --wait web dev >/dev/null 2>&1 || die 'The proxies did not start'
    address=$(lab port dev 5173)
    for _ in {1..120}; do [[ "$(send GET /)" != 200 ]] || break; sleep .5; done
    check_proxy nginx "$(lab port web 8080)"
    check_proxy Vite "$(lab port dev 5173)"
    [[ $bad == 0 ]] || die 'FAILED: proxies'
}
# The checks run next to the start of the temporary API. Their output is shown at the end.
checked() { wait "$checking" || { cat "$work/proxies"; exit 1; }; cat "$work/proxies"; }

scripts/app.sh init >/dev/null
[[ $# != 0 ]] || { scripts/app.sh build >/dev/null 2>&1 & building_api=$!; }
lab build dev >/dev/null 2>&1 & building_dev=$!
scripts/web.sh build >/dev/null 2>&1 || die 'The workbench image was not built'
wait "$building_dev" || die 'The development image was not built'
check_proxies > "$work/proxies" 2>&1 & checking=$!
[[ $# == 0 ]] || { checked; echo 'PASS: proxies. No API and no solver was run.'; exit; }

# --- The built workbench, with a temporary API ---

wait "$building_api" || die 'The API image was not built'
scripts/app.sh up >/dev/null 2>&1
scripts/app.sh import-baseline >/dev/null
scripts/web.sh up >/dev/null 2>&1
WEB_DEV_PORT=0 web --profile dev up --detach dev >/dev/null 2>&1
address=$(web port web 8080)
[[ "$address" == 127.0.0.1:* ]] || die "The workbench is published on $address"
pass 'published on localhost only'
api=$(docker compose port api 8000)
get() { curl --silent --max-time 20 "$@"; }
status() { get --output /dev/null --write-out '%{http_code}' "$@"; }

grep -q '<div id="root">' <<< "$(get "http://$address/")" || die 'The page was not served'
headers=$(get --head "http://$address/" | tr -d '\r')
grep -qi "^content-security-policy: default-src 'none'; script-src 'self'" <<< "$headers" || die 'No content security policy'
pass 'page served with a strict content security policy'
is 'workbench and API give the same runs' \
    "$(get "http://$address/api/v1/runs?limit=100" | sha256sum)" "$(get "http://$api/api/v1/runs?limit=100" | sha256sum)"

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

# Comparisons through both proxies: the API's own answer, and nothing stored.
dev=$(web --profile dev port dev 5173)
[[ "$dev" == 127.0.0.1:* ]] || die "The development server is published on $dev"
for _ in {1..120}; do [[ "$(status "http://$dev/health/ready")" != 200 ]] || break; sleep .5; done
compare() { get -X POST -H 'Content-Type: application/json' -d "{\"reference_run_id\":\"$2\",\"other_run_id\":\"$run\"}" \
    --write-out ' %{http_code}' "http://$1/api/v1/comparisons"; }
records=$(scripts/db.sh fingerprint)
[[ "$records" == *projects* ]] || die 'The records could not be read'
# The archived 0 degree run, the archived failed run, and an ID that is not one.
for case in 'compared 35d712be-6eb8-5abb-ba9a-23f6bff55631' 'withheld bcb6cf97-0c6f-56b9-acaf-7103c28dfadd' '422 x'; do
    read -r want reference <<< "$case"
    answer=$(compare "$api" "$reference")
    [[ "$answer" == *"\"status\":\"$want\""*' 200' || "$answer" == *" $want" ]] || die "Comparison: expected $want, found $answer"
    is "$want: nginx gives the API's answer" "$(compare "$address" "$reference")" "$answer" >/dev/null
    is "$want: Vite gives the API's answer" "$(compare "$dev" "$reference")" "$answer" >/dev/null
    pass "comparison ($want): both proxies give the API's answer"
done
is 'comparing changed no record' "$(scripts/db.sh fingerprint | sha256sum)" "$(sha256sum <<< "$records")"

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
[[ "$(compare "$address" "$run")" == *'"code":"api_unreachable"'*' 502' ]] || die 'A comparison without the API is not reported'
pass 'a missing API is reported, for a comparison too'
is 'the page still loads without the API' "$(status "http://$address/")" 200
docker compose start api >/dev/null 2>&1
for _ in {1..60}; do [[ "$(status "http://$address/health/ready")" != 200 ]] || break; sleep .5; done
is 'the API is found again after a restart' "$(status "http://$address/health/ready")" 200
checked
echo 'PASS: workbench containers. No solver was run.'
