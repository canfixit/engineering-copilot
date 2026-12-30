#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Serve the built workbench next to a temporary API with the archived results, and check
# what its proxy passes on and refuses. The proxies of nginx and of the development server
# are also checked against a stand-in for the API that records every request it receives.
# Never touches the development services.
# Usage: scripts/test-web.sh [proxies]   proxies: only the checks with the stand-in
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
[[ $# == 0 || "$*" == proxies ]] || die 'Usage: scripts/test-web.sh [proxies]'
cd "$root"
work=$(mktemp -d)
COMPOSE_PROJECT_NAME=$(unique ec-web-check)
export COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES="$work/env" API_PORT=0 WEB_PORT=0
# The tags of an installation stay as they are.
export API_IMAGE_TAG=$COMPOSE_PROJECT_NAME WEB_IMAGE_TAG=$COMPOSE_PROJECT_NAME
web() { EC_API_NETWORK="${COMPOSE_PROJECT_NAME}_localhost" \
    docker compose --project-name "$COMPOSE_PROJECT_NAME-web" -f compose.web.yaml "$@"; }
# Each proxy once more, on a network of its own where the stand-in is called "api".
labs=("$COMPOSE_PROJECT_NAME-proxy-web" "$COMPOSE_PROJECT_NAME-proxy-dev")
lab() { EC_API_NETWORK=$lab WEB_DEV_PORT=0 \
    docker compose --project-name "$lab" -f compose.web.yaml --profile dev "$@"; }
cleanup() {
    local status=$?
    [[ -n "$claimed" ]] || { rm -rf -- "$work"; exit "$status"; }
    wait || true  # The checks and builds may still be making something.
    [[ $status == 0 ]] || { web logs --tail 40; docker compose logs --tail 20 api; } || true
    # The projects, the networks, the stand-ins, the volume and the image tags were created by this run.
    for lab in "${labs[@]}"; do
        [[ $status == 0 ]] || lab logs --tail 20 || true
        lab down >/dev/null 2>&1 || true
        docker rm --force "$lab-api" >/dev/null 2>&1 || true
        docker network rm "$lab" >/dev/null 2>&1 || true
    done
    scripts/web.sh stop >/dev/null 2>&1 || true
    docker compose down --volumes >/dev/null 2>&1 || true
    for image in api web web-dev; do docker image rm "engineering-copilot/$image:$COMPOSE_PROJECT_NAME" >/dev/null 2>&1 || true; done
    rm -rf -- "$work"
    exit "$status"
}
checking=()
trap cleanup EXIT
claim "$COMPOSE_PROJECT_NAME"
pass() { echo "ok     $*"; }
is() { [[ "$2" == "$3" ]] || die "$1: expected $3, found $2"; pass "$1"; }

# --- Both proxies, with a stand-in for the API and for the gateway of the assistant ---

# Answers everything, so only the proxy can refuse, and writes one line per request.
# shellcheck disable=SC2016
recorder='for (const [port, to] of [[8000, ""], [8090, "gateway "]]) require("node:http").createServer((request, response) => {
  let body = "";
  request.on("data", (data) => { body += data; }).on("end", () => {
    const { host, origin, "content-type": type, "idempotency-key": key, "x-check": check = "-" } = request.headers;
    const sent = request.method === "POST" ? ` origin=${origin} type=${type} key=${key}` : "";
    console.log(`[${check}] ${to}${request.method} ${request.url} host=${host}${sent} body=${body}`);
    response.setHeader("Content-Type", "application/json").end("{}");
  });
}).listen(port)'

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
    local log="$work/received-$proxy" previous="[mark-$mark] " next="[mark-$((++mark))] "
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
# refuses STATUSES METHOD TARGET [curl arguments]: a request that must be refused. They are
# sent by nothing_received, one after another by a single curl, which is much faster.
refuses() {
    [[ ${#labels[@]} == 0 ]] || batch+=(--next)
    labels+=("$2 $3 ${*:4}") wanted+=("$1")
    batch+=(--silent --max-time 20 --output /dev/null --write-out '%{http_code}\n' --request "$2" --request-target "$3" \
        "${@:4}" -H "X-Check: ${labels[-1]}" "http://$address/")
}
# refuses_raw STATUSES LABEL LINE...: the same for header lines that curl does not send, with
# the request line first and an empty body.
refuses_raw() {
    local line code=none
    exec 3<>"/dev/tcp/${address/://}"
    { printf '%s\r\n' "${@:3}"; printf 'Content-Length: 0\r\nConnection: close\r\n\r\n'; } >&3
    ! read -r -t 20 line <&3 || code=${line:9:3}
    exec 3>&-
    sent=$((sent + 1))
    [[ "$code" =~ ^($1)$ ]] || wrong "$2: expected $1, found $code"
}
nothing_received() {
    local i codes
    mapfile -t codes < <(curl "${batch[@]}")
    [[ ${#codes[@]} == "${#labels[@]}" ]] || wrong "$1: ${#labels[@]} requests, but ${#codes[@]} answers"
    for i in "${!labels[@]}"; do
        [[ "${codes[$i]:-}" =~ ^(${wanted[$i]})$ ]] || wrong "${labels[$i]}: expected ${wanted[$i]}, found ${codes[$i]:-nothing}"
    done
    sent=$((sent + ${#labels[@]})) batch=() labels=() wanted=()
    received
    [[ -z "$records" ]] || wrong "$1, but received:"$'\n'"$records"
    [[ $bad != 0 ]] || pass "$proxy: $1 ($sent requests)"
    sent=0
}
wrong() { echo "FAILED $proxy: $*"; bad=1; }

# The table in docs/adr/0002-workbench-workflow.md, with a body for each.
P=0b0f9a53-6a0e-4c51-9d8e-2f6c1d7ab901 E=c4d2e8b7-19f3-4a6d-8b05-7e9f3a1c5d62
writes=(
    '/api/v1/projects {"name":"x"}'
    '/api/v1/cases {"project_id":"p","template_id":"t","name":"x"}'
    '/api/v1/proposals {"case_id":"c","parameters":{}}'
    "/api/v1/proposals/$P/validate {}"
    "/api/v1/proposals/$P/approve {\"configuration_sha256\":\"h\"}"
    "/api/v1/proposals/$P/reject {\"configuration_sha256\":\"h\",\"comment\":\"no\"}"
    '/api/v1/executions {"proposal_id":"p"}'
    "/api/v1/executions/$E/authorise {\"plan_sha256\":\"h\"}"
    "/api/v1/executions/$E/reject {\"plan_sha256\":\"h\"}"
    "/api/v1/executions/$E/queue {}"
    "/api/v1/executions/$E/cancel {}"
)

# The one request of docs/adr/0005-responses-gateway.md. It goes to the gateway, with every rule of a write.
ask=/copilot/v1/interpret
receipt='{"version":1,"step":1,"sha256":"ba0b7f21de3d8fbaf5cf56dd2b6608f8501c47400f7ee353fb3b7cdb302de65c","receipt":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}'

check_proxy() { # check_proxy NAME ADDRESS
    proxy=$1 address=$2 sent=0
    local batch=() labels=() wanted=()
    local json=(-H 'Content-Type: application/json' -d '{"name":"x"}') compare=/api/v1/comparisons
    local same=(-H "Origin: http://$address" -H 'Content-Type: application/json') key=6f1c-check:1
    local pair='{"reference_run_id":"a","other_run_id":"b"}'
    received

    passes_on 'GET' 'GET /api/v1/runs?limit=1 host=localhost body=' GET '/api/v1/runs?limit=1'
    passes_on 'HEAD' 'HEAD /api/v1/runs host=localhost body=' HEAD /api/v1/runs
    passes_on 'readiness' 'GET /health/ready host=localhost body=' GET /health/ready
    passes_on 'localhost' 'GET /api/v1/runs host=localhost body=' GET /api/v1/runs -H 'Host: localhost:8080'
    passes_on 'LocalHost' 'GET /api/v1/runs host=localhost body=' GET /api/v1/runs -H 'Host: LocalHost:8080'
    [[ $bad != 0 ]] || pass "$proxy: passes on GET and HEAD, as localhost"

    # The one exception to reading. The body has to arrive unchanged.
    passes_on 'comparison' "POST /api/v1/comparisons host=localhost origin=undefined type=application/json key=undefined body=$pair" POST "$compare" \
        -H 'Content-Type: application/json' -d "$pair"
    [[ $bad != 0 ]] || pass "$proxy: passes on a comparison, as localhost"

    # Every write that ADR 0002 lists. The API repeats the check of the host name and the
    # origin, so it has to receive both as they were sent, with the body and the key.
    local row target body
    for row in "${writes[@]}"; do
        read -r target body <<< "$row"
        passes_on "$target" "POST $target host=$address origin=http://$address type=application/json key=$key body=$body" \
            POST "$target" "${same[@]}" -H "Idempotency-Key: $key" -d "$body"
    done
    [[ $bad != 0 ]] || pass "$proxy: passes on the ${#writes[@]} workflow writes, with the original host name and origin"

    # A request to the assistant's gateway, which repeats the checks and so gets what was sent.
    local question='{"version":1,"text":"Set the angle of attack to 5 degrees."}'
    passes_on "$ask" "gateway POST $ask host=$address origin=http://$address type=application/json key=undefined body=$question" \
        POST "$ask" "${same[@]}" -H 'Sec-Fetch-Site: same-origin' -d "$question"
    printf '%25000s' ' ' > "$work/longest-$1"
    printf '%25001s' ' ' > "$work/longer-$1"
    passes_on 'the longest body' "gateway POST $ask host=$address origin=http://$address type=application/json key=undefined body=$(cat "$work/longest-$1")" \
        POST "$ask" "${same[@]}" --data-binary "@$work/longest-$1"
    refuses 413 POST "$ask" "${same[@]}" --data-binary "@$work/longer-$1"
    refuses 411 POST "$ask" "${same[@]}" -H 'Transfer-Encoding: chunked' -d "$question"
    refuses 411 POST "$ask" "${same[@]}"
    # The acknowledgement of docs/adr/0006-rehearsal-sender.md is the same request with another body, and has no place of its own.
    passes_on 'an acknowledgement' "gateway POST $ask host=$address origin=http://$address type=application/json key=undefined body=$receipt" \
        POST "$ask" "${same[@]}" -H 'Sec-Fetch-Site: same-origin' -d "$receipt"
    for target in /copilot/v1/received /received /send; do refuses '404|405' POST "$target" "${same[@]}" -d "$receipt"; done
    for target in "$ask" "$ask?x=1" /copilot/v1/x/../interpret /copilot/; do
        refuses '404|405' GET "$target"
        refuses '404|405' HEAD "$target"
    done
    nothing_received 'the gateway gets one exact request of at most 25,000 bytes, and is never read from'

    # Validate and queue have no fields. {} is their documented body and has to stay supported.
    # A proxy does not judge a payload, so it passes on any other for the API to refuse.
    for target in "/api/v1/proposals/$P/validate" "/api/v1/executions/$E/queue"; do
        for body in '{}' '{"unexpected":1}'; do
            passes_on "$target $body" "POST $target host=$address origin=http://$address type=application/json key=undefined body=$body" \
                POST "$target" "${same[@]}" -H 'Sec-Fetch-Site: same-origin' -d "$body"
        done
        for origin in http://example.com http://localhost:3000 null; do
            refuses 403 POST "$target" -H "Origin: $origin" -H 'Content-Type: application/json' -d '{}'
            refuses 403 POST "$target" -H "Origin: $origin" -H 'Content-Type: application/json' -H 'Sec-Fetch-Site: cross-site' -d '{}'
        done
        refuses 403 POST "$target" "${same[@]}" -H 'Sec-Fetch-Site: cross-site' -d '{}'
    done
    nothing_received 'validate and queue pass on {} from the page, and nothing from another site'

    # allows HOST ORIGIN TYPE [curl arguments]: a write that arrives with exactly these headers.
    allows() {
        passes_on "$*" "POST /api/v1/projects host=$1 origin=$2 type=$3 key=undefined body={}" POST /api/v1/projects \
            -H "Host: $1" -H "Origin: $2" -H "Content-Type: $3" -d '{}' "${@:4}"
    }
    # Port 80 is the default, so a browser leaves it out of the origin.
    # A host name in capitals is the same name, and arrives as it was sent.
    for row in 'localhost:8080 http://localhost:8080' 'LocalHost:8080 http://localhost:8080' 'LOCALHOST http://localhost' 'localhost http://localhost' \
        'localhost:80 http://localhost' 'localhost http://localhost:80' '127.0.0.1 http://127.0.0.1' \
        '127.0.0.1:1 http://127.0.0.1:1' 'localhost:65535 http://localhost:65535'; do
        allows "${row% *}" "${row#* }" application/json
    done
    for type in 'Application/JSON' 'application/json;charset=utf-8' 'application/json; charset=UTF-8'; do
        allows localhost:8080 http://localhost:8080 "$type"
    done
    allows localhost:8080 http://localhost:8080 application/json -H 'Sec-Fetch-Site: same-origin'
    passes_on 'comparison from the page' "POST $compare host=localhost origin=http://$address type=application/json key=undefined body=$pair" \
        POST "$compare" "${same[@]}" -H 'Sec-Fetch-Site: same-origin' -d "$pair"
    [[ $bad != 0 ]] || pass "$proxy: accepts both host names, the default port and a UTF-8 charset"

    # The other server answers these itself, so only the record counts.
    for target in / /openapi.json /docs /health/live /health/readyz /api/v1 /api/v1x/runs /API/v1/runs \
        /api/v1/../../openapi.json /api/v1/%2e%2e/%2e%2e/openapi.json; do refuses '...' GET "$target"; done
    nothing_received 'other paths are not passed on'

    # 403 is the development server's own answer to a foreign name, 400 to a malformed request.
    for host in example.com LocalHost.example.com example.LocalHost localhost.example.com example.localhost localhost.. 127.0.0.2 192.0.2.1 0.0.0.0 '[::1]' \
        '[::1]:8080' 'localhost:x' 'localhost@example.com' 'file:x' 'x-extension:y' '127.1'; do
        refuses '421|403|400' GET /api/v1/runs -H "Host: $host"
    done
    refuses '421|403|400' GET /api/v1/runs -H 'Host;'
    refuses '421|403|400' GET /api/v1/runs --http1.0 -H 'Host:'
    refuses '...' GET http://localhost/api/v1/runs -H 'Host: example.com'
    for host in localhost: localhost:0 localhost:65536 localhost:99999 localhost:100000 localhost:08080 localhost:+80 \
        localhost:80:80 'localhost,localhost' 'localhost localhost'; do
        refuses '421|403|400' GET /api/v1/runs -H "Host: $host"
        refuses '421|403|400' POST /api/v1/projects -H "Host: $host" -H "Origin: http://$host" -H 'Content-Type: application/json' -d '{}'
    done
    for host in example.com example.localhost 192.0.2.1 '[::1]' copilot copilot:8090; do
        for target in /api/v1/projects "$ask"; do
            refuses '421|403' POST "$target" -H "Host: $host" -H "Origin: http://$host" -H 'Content-Type: application/json' -d '{}'
        done
    done
    for line in 'POST /api/v1/projects HTTP/1.1' "POST $compare HTTP/1.1" "POST $ask HTTP/1.1" 'GET /api/v1/runs HTTP/1.1'; do
        for host in "$address" example.com; do
            refuses_raw '421|403|400' "$line, two hosts" "$line" "Host: $address" "Host: $host" "Origin: http://$address" 'Content-Type: application/json'
        done
        refuses_raw '421|403|400' "$line, no host" "$line" "Origin: http://$address" 'Content-Type: application/json'
    done
    for host in example.com example.localhost 192.0.2.1 '[::1]'; do
        refuses '421|403' POST "$compare" -H "Host: $host" "${json[@]}"
    done
    refuses '421|403|400' POST "$compare" --http1.0 -H 'Host:' "${json[@]}"
    nothing_received 'only localhost is accepted as the host name'

    # From here on, only what is named is wrong: the origin and the type are those of the page.
    json=("${same[@]}" -d '{}')
    for row in "${writes[@]}" "$compare {}" "$ask {}"; do
        target=${row%% *}
        for method in PUT PATCH DELETE OPTIONS PROPFIND post; do refuses '405|400' "$method" "$target" "${json[@]}"; done
        for name in X-HTTP-Method-Override X-HTTP-Method X-Method-Override; do
            refuses 405 POST "$target" "${json[@]}" -H "$name: DELETE"
            refuses 405 POST "$target" "${json[@]}" -H "$name;"
        done
    done
    for name in X-HTTP-Method-Override X-HTTP-Method X-Method-Override; do refuses 405 GET /api/v1/projects -H "$name;"; done
    refuses 405 GET /api/v1/projects -H 'X-HTTP-Method-Override: POST'
    refuses 405 OPTIONS "$compare" -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: POST'
    refuses 405 OPTIONS /api/v1/projects -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: POST'
    for target in runs templates artifacts import worker launch "projects/$P" "cases/$P" "cases/$P/revisions" "runs/$P/assessment" \
        "proposals/$P" "proposals/$P"/{queue,cancel,authorise,revise} \
        "executions/$E" "executions/$E"/{approve,validate,prepare,plan,claim,run,launch,start,interrupt,recover,result,events}; do
        refuses 405 POST "/api/v1/$target" "${json[@]}"
    done
    nothing_received 'every other write is refused'

    for id in "${P^^}" "${P/b/B}" "${P//-/}" "${P%1}" "${P}1" "{$P}" "urn:uuid:$P" "${P/-/%2d}" "${P/0/%30}" "$P,$P" "${P/b/g}" \
        "$P%20" "$P%00" "$P/." "./$P" "x/../$P" "%2e%2e/proposals/$P" "$P;x" "${P/-/_}" 1 latest '' '*'; do
        refuses '400|404|405' POST "/api/v1/proposals/$id/approve" "${json[@]}"
        refuses '400|404|405' POST "/api/v1/executions/$id/queue" "${json[@]}"
    done
    nothing_received 'only a canonical ID is accepted'

    # Another page of this computer, another site, and what is not an origin of any page.
    local port=${address#*:}
    for row in "${writes[@]}" "$ask {}"; do
        target=${row%% *}
        refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}'
        refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}' -H 'Sec-Fetch-Site: same-origin'
        for origin in null http://example.com http://127.0.0.1:3000 "http://localhost:$port"; do
            refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}' -H "Origin: $origin"
        done
        refuses 403 POST "$target" "${json[@]}" -H 'Sec-Fetch-Site: cross-site'
        # Without a body and a type, as a form or a script of another site can send it.
        refuses 403 POST "$target" -H 'Origin: http://example.com'
    done
    for target in /api/v1/projects "$compare" "$ask"; do
        for origin in null http://127.0.0.1 http://127.0.0.1:80 "https://$address" "http://$address/" "http://$address/x" "http://$address//x" "http://$address?" \
            "http://$address#" "http://x@$address" "http://$address@example.com" "http://$address.example.com" "http://example.com:$port" \
            "http://127.0.0.1:0$port" "http://127.0.0.1:" "http://$address:80" "$address" "//$address" "HTTP://$address" file:// \
            "http://$address http://$address" "http://$address, http://$address" "http://$address,http://example.com" \
            "http://[::1]:$port" "http://127.1:$port" "http://127.0.0.1.:$port" "http://127x0x0x1:$port"; do
            refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}' -H "Origin: $origin"
        done
        for origin in "http://$address" http://example.com null; do
            refuses 403 POST "$target" "${json[@]}" -H "Origin: $origin"
            refuses 403 POST "$target" -H "Origin: $origin" "${json[@]}"
        done
        for site in cross-site same-site none Same-Origin same-originx 'same-origin, same-origin' 'same-origin,cross-site'; do
            refuses 403 POST "$target" "${json[@]}" -H "Sec-Fetch-Site: $site"
        done
        refuses 403 POST "$target" "${json[@]}" -H 'Sec-Fetch-Site: same-origin' -H 'Sec-Fetch-Site: cross-site'
        refuses 403 POST "$target" "${json[@]}" -H 'Sec-Fetch-Site: cross-site' -H 'Sec-Fetch-Site: same-origin'
        refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}' -H 'Origin: http://example.com' \
            -H 'X-Forwarded-Host: example.com' -H 'X-Forwarded-Proto: http' -H 'Forwarded: host=example.com;proto=http'
        refuses 403 POST "$target" "${json[@]}" -H 'Sec-Fetch-Site;'
        refuses 403 POST "$target" "${json[@]}" -H 'Sec-Fetch-Site;' -H 'Sec-Fetch-Site: same-origin'
        refuses 403 POST "$target" "${json[@]}" -H 'Sec-Fetch-Site: same-origin' -H 'Sec-Fetch-Site: same-origin'
    done
    # An empty origin is not a missing one, which a program may have for a comparison.
    for target in /api/v1/projects "$compare" "$ask"; do
        refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}' -H 'Origin;'
        refuses 403 POST "$target" -H 'Content-Type: application/json' -d '{}' -H 'Origin;' -H 'Origin;'
        refuses 403 POST "$target" "${json[@]}" -H 'Origin;'
        refuses 403 POST "$target" -H 'Origin;' "${json[@]}"
    done
    refuses 403 POST /api/v1/projects "${json[@]}" -H 'Host: localhost:8080'
    refuses 403 POST /api/v1/projects "${json[@]}" -H 'Origin: http://localhost' -H 'Host: localhost:8080'
    nothing_received 'a write needs the origin of the page, and a comparison no other one'

    for row in "${writes[@]}" "$ask {}"; do
        target=${row%% *}
        refuses 415 POST "$target" -H "Origin: http://$address"
        refuses 415 POST "$target" -H "Origin: http://$address" -H 'Content-Type:' -d '{}'
        for type in text/plain application/x-www-form-urlencoded 'multipart/form-data; boundary=x'; do
            refuses 415 POST "$target" -H "Origin: http://$address" -H "Content-Type: $type" -d '{}'
        done
    done
    for target in /api/v1/projects "$ask"; do
        for type in application/jsonx application/json-patch+json application/ld+json text/json '*/*' 'application/json;' 'application/json; charset=latin1' \
            'application/json; charset=utf-8; charset=utf-8' 'application/json; charset=utf-8x' 'application/json; x=1' 'application/json, text/plain' \
            'application/json,application/json' 'text/plain; application/json' 'text/plain, application/json'; do
            refuses 415 POST "$target" -H "Origin: http://$address" -H "Content-Type: $type" -d '{}'
        done
        refuses 415 POST "$target" -H "Origin: http://$address" -H 'Content-Type;' -d '{}'
        refuses 415 POST "$target" "${json[@]}" -H 'Content-Type: application/json'
        refuses 415 POST "$target" "${json[@]}" -H 'Content-Type: text/plain'
        refuses 415 POST "$target" -H 'Content-Type: text/plain' "${json[@]}"
    done
    nothing_received 'a write needs JSON'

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

    local rest
    for row in "${writes[@]}"; do
        target=${row%% *} rest=${row%% *} rest=${rest#/api/v1/}
        for target in "$target/" "$target//" "$target?" "$target?x=1" "$target?_method=DELETE" "$target#" "$target#x" "$target/." "$target/x/.." \
            "$target/x" "$target.json" "$target;x" "$target%20" "$target%00" "$target%0a" "$target%2f" "$target%3f" "$target%23" "$target\\" \
            "${target}x" "${target%?}" "/$target" "/api//v1/$rest" "/api/v1//$rest" "/api/v1/./$rest" "/x/../api/v1/$rest" \
            "/api/v1/runs/../$rest" "/api/v1/runs/%2e%2e/$rest" "/api/v1/runs/..%2f$rest" "/%61pi/v1/$rest" "/api%2fv1/$rest" \
            "/api/v1%2f$rest" "/api\\v1/$rest" "/api/v1\\$rest" "/api/v1/%$(printf %x "'$rest")${rest:1}" "/api/v1/%25$(printf %x "'$rest")${rest:1}" \
            "/API/v1/$rest" "/api/V1/$rest" "/api/v1/${rest^}" "${target^^}" "/$rest" "/v1/$rest" "/api/v2/$rest" \
            "http://$address$target" "http://localhost$target" "http://example.com$target" "http:$target" "${target#/}"; do
            refuses '400|404|405|421' POST "$target" "${json[@]}"
        done
    done
    for target in "$ask/" "$ask//" "$ask?" "$ask?x=1" "$ask#" "$ask#x" "$ask/." "$ask/x" "$ask/x/.." "$ask.json" "$ask;x" "$ask%20" "$ask%00" "$ask%0a" \
        "$ask%2f" "$ask%3f" "$ask%23" "$ask\\" "${ask}x" "${ask%t}" "/$ask" /copilot//v1/interpret /copilot/v1//interpret /copilot/./v1/interpret \
        /copilot/v1/./interpret /x/../copilot/v1/interpret /copilot/v1/x/../interpret /copilot/v1/%2e%2e/v1/interpret /%63opilot/v1/interpret \
        /copilot%2fv1/interpret /copilot/v1%2finterpret /copilot/v1/%69nterpret /copilot/v1/%2569nterpret '/copilot\v1/interpret' \
        /Copilot/v1/interpret /copilot/V1/interpret "${ask^^}" /copilot/v2/interpret /copilot/interpret /interpret /api/v1/interpret \
        /api/v1/copilot/v1/interpret /api/v1/../../copilot/v1/interpret /copilot/v1/responses /v1/responses \
        "http://$address$ask" "http://localhost$ask" "http://copilot:8090$ask" "http:$ask" "${ask#/}"; do
        refuses '400|404|405|421' POST "$target" "${json[@]}"
    done
    nothing_received 'a write and a request to the gateway are accepted on their exact path only'
}

# The archived 5 degree run, whose ID is the same in every installation.
run=a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5

start_proxy() { # start_proxy NETWORK SERVICE PORT NAME: one proxy with its own stand-in, and its checks
    lab=$1 bad=0
    docker network create --opt com.docker.network.bridge.enable_ip_masquerade=false "$lab" >/dev/null
    docker run --detach --name "$lab-api" --network "$lab" --network-alias api --network-alias copilot --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user 10001:10001 --init \
        "engineering-copilot/web-dev:$WEB_IMAGE_TAG" node -e "$recorder" >/dev/null
    lab up --detach --wait "$2" >/dev/null 2>&1 || die "$4 did not start"
    address=$(lab port "$2" "$3")
    for _ in {1..120}; do [[ "$(send GET /)" != 200 ]] || break; sleep .5; done
    check_proxy "$4" "$address"
    [[ $bad == 0 ]] || die "FAILED: $4"
}
# The checks run next to the start of the temporary API. Their output is shown at the end.
checked() {
    local i failed=0
    for i in "${!checking[@]}"; do wait "${checking[$i]}" || failed=1; cat "$work/proxy-$i"; done
    [[ $failed == 0 ]] || exit 1
}

scripts/app.sh init >/dev/null
[[ $# != 0 ]] || { scripts/app.sh build >/dev/null 2>&1 & building_api=$!; }
web build dev >/dev/null 2>&1 & building_dev=$!
scripts/web.sh build >/dev/null 2>&1 || die 'The workbench image was not built'
wait "$building_dev" || die 'The development image was not built'
# The cleanup belongs to this shell, not to these two.
(trap - EXIT; start_proxy "${labs[0]}" web 8080 nginx) > "$work/proxy-0" 2>&1 & checking+=($!)
(trap - EXIT; start_proxy "${labs[1]}" dev 5173 Vite) > "$work/proxy-1" 2>&1 & checking+=($!)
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

for method in PUT PATCH DELETE; do
    is "$method is refused" "$(status -X "$method" -H 'Content-Type: application/json' -d '{"name":"x"}' "http://$address/api/v1/projects")" 405
done
is 'a write without an origin is refused' "$(status -H 'Content-Type: application/json' -d '{"name":"x"}' "http://$address/api/v1/projects")" 403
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

# Writes through both proxies: a refusal stores nothing, and what is accepted reaches the API
# once, with the host name, the origin and the key it was sent with.
create() { # create ADDRESS ORIGIN TYPE [curl arguments]
    get -X POST -H "Origin: $2" -H "Content-Type: $3" -H 'Idempotency-Key: web-check-1' -d '{"name":"Synthetic proxy check"}' \
        --write-out ' %{http_code}' "${@:4}" "http://$1/api/v1/projects"
}
for proxy in "$address" "$dev"; do
    for refused in "http://example.com application/json 403" "http://localhost:3000 application/json 403" "null application/json 403" \
        "http://$proxy text/plain 415"; do
        read -r origin type want <<< "$refused"
        answer=$(create "$proxy" "$origin" "$type")
        [[ "$answer" == *" $want" ]] || die "Write from $origin as $type: expected $want, found $answer"
    done
    answer=$(create "$proxy" "http://$proxy" application/json -H 'Sec-Fetch-Site: cross-site')
    [[ "$answer" == *' 403' ]] || die "Write marked cross-site: expected 403, found $answer"
done
is 'refused writes changed no record' "$(scripts/db.sh fingerprint | sha256sum)" "$(sha256sum <<< "$records")"
created=$(create "$address" "http://$address" application/json)
[[ "$created" == *'"name":"Synthetic proxy check"'*' 201' ]] || die "The project was not created: $created"
pass 'nginx: a project is created from the page'
is 'Vite: the same request with the same key gives the same project' "$(create "$dev" "http://$dev" application/json)" "$created" >/dev/null
pass 'Vite: the same request with the same key gives the same project'
is 'one project was created' "$(get "http://$api/api/v1/projects" | python3 -c 'import json, sys; print(json.load(sys.stdin)["total"])')" 2

# Validate and queue with their documented body {}, on records of the temporary database.
act() { # act ADDRESS PATH BODY [curl arguments]: from the page that ADDRESS serves
    get -X POST -H "Origin: http://$1" -H 'Content-Type: application/json' -d "$3" --write-out ' %{http_code}' "${@:4}" "http://$1/api/v1$2"
}
field() { python3 -c '
import json, sys
value = json.loads(sys.stdin.read().rpartition(" ")[0])
for name in sys.argv[1].split("."): value = value[name]
print(value)' "$1"; }
unchanged() { is "$1" "$(scripts/db.sh fingerprint | sha256sum)" "$(sha256sum <<< "$records")"; }
template=$(get "http://$api/api/v1/templates" | python3 -c 'import json, sys; [t] = json.load(sys.stdin)["items"]; print(t["id"])')
case_id=$(act "$address" /cases "{\"project_id\":\"$(field id <<< "$created")\",\"template_id\":\"$template\",\"name\":\"Synthetic proxy check\"}" | field id)
draft() { act "$1" /proposals "{\"case_id\":\"$case_id\",\"parameters\":{\"angle_of_attack\":{\"value\":5,\"unit\":\"deg\"}}}" | field id; }

# only_empty LABEL PATH: the API, directly and through either proxy, refuses a field that these
# two do not have, and any other site. Neither changes anything.
only_empty() {
    local proxy answer
    records=$(scripts/db.sh fingerprint)
    for proxy in "$api" "$address" "$dev"; do
        answer=$(act "$proxy" "$2" '{}' -H 'Sec-Fetch-Site: cross-site')
        [[ "$answer" == *' 403' ]] || die "$1 from another site: expected 403, found $answer"
        answer=$(act "$proxy" "$2" '{"unexpected":1}')
        [[ "$answer" == *'"code":"invalid_request"'*' 422' ]] || die "$1 with an unexpected payload: expected a refusal, found $answer"
    done
    unchanged "$1: a refused request changed no record"
}
for proxy in "$address" "$dev"; do
    proposal=$(draft "$proxy")
    only_empty validate "/proposals/$proposal/validate"
    answer=$(act "$proxy" "/proposals/$proposal/validate" '{}')
    [[ "$answer" == *' 200' ]] || die "Validate with {}: $answer"
    is 'validate accepts {}' "$(field status <<< "$answer")" AWAITING_APPROVAL
done
answer=$(act "$address" "/proposals/$proposal/approve" "{\"configuration_sha256\":\"$(field proposed_revision.configuration_sha256 <<< "$answer")\"}")
execution=$(act "$address" /executions "{\"proposal_id\":\"$(field id <<< "$answer")\"}" | field id)
only_empty queue "/executions/$execution/queue"
# {} is accepted as a request. Only the missing plan and authorisation stand in its way.
for proxy in "$address" "$dev"; do
    answer=$(act "$proxy" "/executions/$execution/queue" '{}')
    is 'queue accepts {}, but not without an authorisation' "${answer##* } $(field error.code <<< "$answer")" '409 invalid_transition'
done
unchanged 'an unauthorised execution stays as it was'
pass 'an unexpected payload is refused by the API, directly and through both proxies'

# Nobody has started a gateway here. The rest of the workbench does not need one.
for proxy in "$address" "$dev"; do
    answer=$(get -X POST -H "Origin: http://$proxy" -H 'Content-Type: application/json' -d '{"version":1,"text":"5 degrees"}' \
        --write-out ' %{http_code}' "http://$proxy$ask")
    [[ "$answer" == *' 50'[024] ]] || die "The assistant without its gateway: $answer"
    [[ "$proxy" != "$address" ]] || is 'nginx says that there is no gateway' "$answer" \
        '{"error":{"code":"gateway_unreachable","message":"The gateway of the assistant did not answer.","details":[]}} 502'
    is 'without a gateway everything else still works' "$(status "http://$proxy/") $(status "http://$proxy/api/v1/runs")" '200 200'
done
unchanged 'and nothing was recorded'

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
