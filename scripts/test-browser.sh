#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Check the workbench in a real browser, built from this tree. The real solver is never started,
# and the workbench on port 8080 is not touched.
# Usage: scripts/test-browser.sh [assistant | isolated [requests] | outcomes | live]
#        scripts/test-browser.sh demo DIRECTORY
#
#   (none)    Recorded API answers, served without an API: archived, executed, failed, synthetic,
#             incompatible and missing evidence, in Inspect and Compare. Set EXECUTED_EVIDENCE to
#             an evidence/executions directory to read the original files of the two runs of the
#             v0.3.0 acceptance. They are mounted read-only.
#   assistant The synthetic test of the assistant, through nginx and through the development server, with the
#             gateway that makes its answers up, and then without any gateway. Recorded API answers.
#             No credential, no model and no way out.
#   isolated  A temporary API and database with the archived results, through nginx and through the
#             development server: the same views, then Review & Execute from a new project to a
#             queued attempt. Meshing is real. No approval is typed and nothing is launched. Then the
#             offline rehearsal of the OpenAI assistant, with a sender and a stand-in for the provider, and
#             the OpenAI assistant with the live parts of ADR 0007, a made-up credential and a stand-in too.
#             No way out. With "requests" only these two.
#   outcomes  Watches scripts/test-worker.sh, which runs unchanged, with its stub and its own
#             database: attempts that run, end, fail, are refused or are interrupted.
#   live      Reads the API that scripts/app.sh started, and so its database. For the person whose
#             installation it is, not for a routine test.
#   demo      Films docs/workbench-demo.md in an installation like that of "isolated", plays the file
#             to its end, and leaves it in a new directory in DIRECTORY, outside this repository.
#
# Writes observations and screenshots to a new directory, evidence/browser-*.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/rehearsal.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/stand-in.sh"
mode=${1:-recorded}
[[ $# -le 1 && "$mode" =~ ^(recorded|assistant|isolated|outcomes|live)$ || $# == 2 && $mode == demo || "$*" == 'isolated requests' ]] ||
    die 'Usage: scripts/test-browser.sh [assistant | isolated [requests] | outcomes | live | demo DIRECTORY]'
if [[ $mode == demo ]]; then
    films=$(existing_dir "$2")
    ! git -C "$films" rev-parse --git-dir >/dev/null 2>&1 || die 'Choose a directory outside any Git repository.'
fi
temporary=  # Whether this run has an API, a database and a stub of its own.
[[ $mode != isolated && $mode != demo ]] || temporary=yes
cd "$root"
# Chromium with its libraries and Node.js. Playwright itself is not used. About 1 GB to download.
browser=mcr.microsoft.com/playwright@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f
docker image inspect "$browser" >/dev/null 2>&1 || die "The browser image is missing. Run: docker pull $browser"
project=$(unique ec-browser)
work=$(mktemp -d)
export WEB_IMAGE_TAG=$project WEB_PORT=0 WEB_DEV_PORT=0 EC_API_NETWORK=$project
[[ $mode != live ]] || EC_API_NETWORK="${COMPOSE_PROJECT_NAME:-engineering-copilot}_localhost"
if [[ -n "$temporary" || $mode == outcomes ]]; then
    # An image, a project, settings and a database of this run only. The checks and the cleanup know
    # only this name, so one that is exported in the terminal must not be used.
    export POSTGRES_DB=engineering_copilot
    export API_IMAGE_TAG=$project COMPOSE_PROJECT_NAME="$project-api" COMPOSE_ENV_FILES="$work/env" API_PORT=0
    EC_API_NETWORK="${COMPOSE_PROJECT_NAME}_localhost"
fi
files=(-f compose.web.yaml --profile dev)
if [[ $mode == assistant ]]; then
    files=(-f compose.web.yaml -f compose.copilot.yaml --profile dev --profile fake)
    # compose.copilot.yaml names a credential in HOME for the live gateway, which is never started
    # here. This HOME has none, and Compose is not to read the settings of an installation.
    export COMPOSE_ENV_FILES="$work/env"; touch "$COMPOSE_ENV_FILES"
    export DOCKER_CONFIG=${DOCKER_CONFIG:-$HOME/.docker} HOME="$work" COPILOT_IMAGE_TAG=$project
    COPILOT_USER="$(id -u):$(id -g)"
    export COPILOT_USER
fi
if [[ $mode == isolated ]]; then
    COPILOT_USER="$(id -u):$(id -g)"
    export COPILOT_USER COPILOT_IMAGE_TAG=$project REHEARSAL_DIR="$work/none" REHEARSAL_FAULT=none
fi
web() { docker compose --project-name "$project" "${files[@]}" "$@"; }
# The workbench of the rehearsal is another one, next to the same temporary API.
rehearsal() { docker compose --project-name "$own-rehearsal" -f compose.web.yaml -f compose.rehearsal.yaml --profile dev "$@"; }
own=$project
# So is that of the live parts. HOME is one of this run, where compose.copilot.yaml finds a made-up credential. See stand-in.sh.
live_project=$own-live
real_docker=${DOCKER_CONFIG:-$HOME/.docker}
live_files=(-f compose.web.yaml -f compose.copilot.yaml -f "$work/isolated.yaml" --profile dev --profile live)
with_live() { DOCKER_CONFIG=$real_docker HOME="$work/home" docker compose --project-name "$live_project" "${live_files[@]}" "$@"; }
stacks=("$project")
[[ $mode != assistant ]] || stacks=("$project-web" "$project-dev")  # Both proxies at the same time.
worker_test=
answering=
cleanup() {
    local status=$? stack
    trap - EXIT
    [[ -n "$claimed" ]] || { rm -rf -- "$work"; exit "$status"; }
    # Without this it would wait for notes forever after a check that failed.
    [[ -z "$answering" ]] || kill "$answering" 2>/dev/null || true
    # The containers, the images' tags, the networks and the database were created by this run.
    for stack in "${stacks[@]}"; do
        docker rm --force "$stack-chromium" >/dev/null 2>&1 || true
        docker compose --project-name "$stack" "${files[@]}" down >/dev/null 2>&1 || true
    done
    if [[ -n "$worker_test" ]]; then
        # It cleans up after itself, but could not remove a network that the workbench was still on.
        kill "$worker_test" 2>/dev/null || true
        wait "$worker_test" 2>/dev/null || true
        docker network rm "$EC_API_NETWORK" >/dev/null 2>&1 || true
    fi
    if [[ $mode == isolated ]]; then
        [[ $status == 0 ]] || { rehearsal logs --tail 20; with_live logs --tail 20; peer; } 2>/dev/null || true
        docker rm --force "$own-rehearsal-chromium" "$live_project-chromium" "$live_project-peer" >/dev/null 2>&1 || true
        rehearsal down >/dev/null 2>&1 || true
        [[ ! -e "$work/isolated.yaml" ]] || with_live down >/dev/null 2>&1 || true
    fi
    if [[ -n "$temporary" ]]; then
        [[ $status == 0 ]] || docker compose logs --tail 20 api || true
        remove_executions || true  # Asks the database, so before that is gone.
        docker compose --profile worker down --volumes >/dev/null 2>&1 || true
    fi
    for image in web web-dev api stub-worker copilot-fake copilot copilot-sender copilot-egress copilot-provider; do docker image rm "engineering-copilot/$image:$project" >/dev/null 2>&1 || true; done
    [[ "$EC_API_NETWORK" != "$project" ]] || docker network rm "$project" >/dev/null 2>&1 || true
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
claim "$project"

case $mode in
    recorded|assistant) docker network create --internal "$project" >/dev/null;;
    outcomes) touch "$COMPOSE_ENV_FILES";;  # Read by Compose for the workbench, which has no settings.
    live) docker network inspect "$EC_API_NETWORK" >/dev/null 2>&1 || die 'The API is not running. Run scripts/app.sh up first.';;
    isolated|demo)
        # The stub of scripts/test-worker.sh, and proof that it is one.
        real=$(image_id "$OPENFOAM_IMAGE")
        stub=engineering-copilot/stub-worker:$project
        docker build -q -t "$stub" --build-arg "BASE=$OPENFOAM_IMAGE" --build-arg MODE=converged tests/fixtures/stub-worker >/dev/null
        [[ $(docker image inspect --format '{{index .Config.Labels "engineering-copilot.stub-solver"}}' "$stub") == true &&
           $(image_id "$stub") != "$real" ]] && sandbox "$stub" grep -q 'STUB SOLVER' /usr/bin/simpleFoam ||
            die 'Stub image not confirmed. Nothing was run.'
        export OPENFOAM_IMAGE=$stub
        scripts/app.sh init >/dev/null
        scripts/app.sh build >/dev/null 2>&1 || die 'The API image was not built'
        scripts/app.sh up >/dev/null 2>&1 || die 'The temporary API did not start'
        scripts/app.sh import-baseline >/dev/null;;
esac
services=(web dev)
[[ $mode != assistant ]] || services+=(copilot-fake)
web build "${services[@]}" >/dev/null 2>&1 || die 'The workbench images were not built'
[[ $mode != isolated ]] || rehearsal build "${rehearsal_parts[@]}" >/dev/null 2>&1 || die 'The images of the rehearsal were not built'
docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    "engineering-copilot/web-dev:$WEB_IMAGE_TAG" cat node_modules/axe-core/axe.min.js > "$work/axe.min.js"
out=$(new_dir evidence/browser)
{ git rev-parse HEAD 'HEAD^{tree}'; git status --porcelain; echo "$browser"; echo "$mode"; } > "$out/source.txt"
if [[ $mode == demo ]]; then
    # Files that differ from the commit are named above. With their hashes the film can still be matched to a later commit.
    git ls-files -z --modified --others --exclude-standard | xargs -0r sha256sum -- >> "$out/source.txt"
fi
executed=()
if [[ $mode == recorded && -n "${EXECUTED_EVIDENCE:-}" ]]; then
    executed=(--mount "type=bind,src=$(existing_dir "$EXECUTED_EVIDENCE"),dst=/executed,readonly")
fi
# The film compares its times, captions and title pages with the guide, and what it says of the live request with its record.
[[ $mode != demo ]] || executed=(--mount "type=bind,src=$root/docs/workbench-demo.md,dst=/guide.md,readonly"
    --mount "type=bind,src=$root/docs/copilot-smoke-test.md,dst=/live-record.md,readonly")

# check SCRIPT SERVICE PORT [arguments]: the browser shares the network of the service, so that the
# page has the address 127.0.0.1, the only one its proxy accepts. It has no other network.
check() {
    web up --detach --wait "$2" >/dev/null 2>&1 || die "The service $2 did not start"
    mkdir -p "$out/$2"
    echo "== $2, $1, $mode"
    docker run --rm --name "$project-chromium" --network "container:$(web ps --quiet "$2")" --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user "$(id -u):$(id -g)" --init --shm-size=512m --env HOME=/tmp \
        --tmpfs /tmp:rw,nosuid,nodev,size=512m \
        --mount "type=bind,src=$root/frontend,dst=/app,readonly" \
        --mount "type=bind,src=$root/results/baseline,dst=/baseline,readonly" \
        --mount "type=bind,src=$work/axe.min.js,dst=/axe/axe.min.js,readonly" "${executed[@]}" \
        --mount "type=bind,src=$out/$2,dst=/out" \
        "$browser" node "/app/tests/browser/$1.ts" "${mode/assistant/recorded}" "http://127.0.0.1:$3" /out "${@:4}" | tee -a "$out/$2/$1.txt"
}

# What a person would do at the terminal while the page waits: the check leaves a note with the ID
# of its attempt. Only these two commands exist, and neither is given an answer to type. Without
# a terminal, "run" refuses before it claims anything, which is what the check wants to see.
terminal() { # terminal DIRECTORY
    local note id code
    while sleep .3; do
        for note in "$1"/*.prepare "$1"/*.launch; do
            [[ -s "$note" && ! -e "${note%.*}.exit" ]] || continue
            read -r id < "$note"
            execution_dir "$id" >/dev/null
            code=0
            if [[ "$note" == *.prepare ]]; then
                scripts/worker.sh prepare "$id" > "${note%.*}.log" 2>&1 < /dev/null || code=$?
            else
                scripts/worker.sh run "$id" > "${note%.*}.log" 2>&1 < /dev/null || code=$?
            fi
            echo "$code" > "${note%.*}.exit"
        done
    done
}

nothing_launched() {
    local id ids launched
    sql() { docker compose exec -T db psql -X -U postgres -d engineering_copilot -qAt -v ON_ERROR_STOP=1 -c "$1"; }
    launched=$(sql "SELECT (SELECT count(*) FROM execution_events WHERE to_status IN ('CLAIMED', 'LAUNCHING', 'RUNNING', 'COMPLETED'))
              + (SELECT count(*) FROM simulation_runs WHERE execution_id IS NOT NULL)")
    ids=$(sql 'SELECT id FROM executions')
    [[ -n "$ids" ]] || die 'The check requested no execution'
    [[ "$launched" == 0 ]] || die 'Something was launched'
    while read -r id; do [[ ! -e "$(execution_dir "$id")/run" ]] || die "Something was launched: $id"; done <<< "$ids"
    echo 'ok     nothing was claimed for launch, and no run directory exists'
}

# The three approved requests of docs/adr/0006-rehearsal-sender.md, from a page through one proxy, next to the temporary
# API. Counts what the stand-in for the provider got, which the page cannot know. KIND is "rehearsal", or "live" for
# the parts of docs/adr/0007-live-sender.md, whose networks are all without a way out here.
rehearse() ( # rehearse SERVICE PORT HOW KIND
    trap - EXIT
    service=$1 kind=$4
    post() { curl --silent --show-error --fail --max-time 20 -X POST "http://$(docker compose port api 8000)/api/v1/$1" -H 'Content-Type: application/json' -d "$2" |
        python3 -I -c 'import json, sys; print(json.load(sys.stdin)["id"])'; }
    template=$(curl --silent --fail --max-time 20 "http://$(docker compose port api 8000)/api/v1/templates?limit=1" |
        python3 -I -c 'import json, sys; print(json.load(sys.stdin)["items"][0]["id"])')
    in_project=$(post projects "{\"name\":\"Synthetic $kind, $service\"}")
    in_case=$(post cases "{\"project_id\":\"$in_project\",\"template_id\":\"$template\",\"name\":\"Synthetic $kind, $service\"}")
    records=$(scripts/db.sh fingerprint)
    files_before=$(find evidence results -type f -not -path 'evidence/browser-*' -print0 | sort -z | xargs -0 sha256sum | sha256sum)
    # stage NAME FAULT: a new approval, and new containers   renew: a new gateway and a new sender with the same ledger
    if [[ $kind == live ]]; then
        export DOCKER_CONFIG=$real_docker HOME="$work/home"
        project=$live_project files=("${live_files[@]}")
        compose() { web "$@"; }
        base_images
        [[ -e "$work/tls/credential" ]] || prepare
        state="$HOME/.local/state/engineering-copilot/openai-live"
        saw() { peer; }
        stage() { approve; stand_in "$2"; live_up; sleep 6; }  # nginx remembers the address of a gateway for 5 seconds.
        renew() { live_up; sleep 6; }
    else
        project=$own-rehearsal files=(-f compose.web.yaml -f compose.rehearsal.yaml --profile dev)
        saw() { provider_log; }
        stage() {
            export REHEARSAL_DIR="$work/$own-$service-$1" REHEARSAL_FAULT=$2
            rehearsal_files "$REHEARSAL_DIR"
            rehearsal_provision "$REHEARSAL_DIR" >/dev/null
            rehearsal_renew "${rehearsal_parts[@]}"
            sleep 6
        }
        renew() { rehearsal_renew copilot copilot-sender; sleep 6; }
    fi
    got() { # got LABEL HASHES: what the stand-in has got, and that nobody even connected more often
        local found times; found=$(saw | sed -n 's/.*"event":"request".*"sha256":"\([0-9a-f]*\)".*/\1/p' | xargs)
        times=$(saw | grep -c '"event":"connection"' || true)
        [[ "$found" == "$2" && $times == "$(wc -w <<< "$2")" ]] || die "FAILED $service, $kind, $1: the stand-in got '$found', in $times connections"
        echo "ok     $service, $kind: $1"
    }
    counted() { # counted NUMBER: how many requests the gateway and the sender say that they sent since they started
        local part times
        for part in copilot copilot-sender; do
            times=$(web logs --no-color --no-log-prefix "$part" | grep -c '"sent":true' || true)
            [[ $times == "$1" ]] || die "FAILED $service, $kind: $part counts $times requests, not $1"
        done
        echo "ok     $service, $kind: the logs of the gateway and of the sender count $1"
    }
    ask() { check rehearsal "$service" "$port" "$how" "$1" "$in_project" "$in_case" "$kind"; }
    port=$2 how=$3
    reviewed=$(rehearsal_hashes | xargs)
    stage steps none
    ask nothing
    got 'offline, a preview, an edit after the confirmation and giving up reached the stand-in 0 times' ''
    ask steps
    got 'three steps, each clicked more than once, reached it 3 times, with the reviewed bodies in order' "$reviewed"
    counted 3
    renew
    ask again
    got 'nothing more did after a restart' "$reviewed"
    counted 0
    stage timeout silent
    ask timeout
    got 'a request that was never answered reached it once, and no other one followed' "${reviewed%% *}"
    counted 1
    stage lost none
    ask lost
    got 'an answer that was right and lost in the browser: one request, and no other one followed' "${reviewed%% *}"
    renew
    ask stopped
    got 'nor with a new gateway and a new sender' "${reviewed%% *}"
    counted 0
    [[ "$(scripts/db.sh fingerprint)" == "$records" ]] || die "FAILED: the $kind part changed a record"
    echo "ok     $service, $kind: every table of the database is as it was before"
    [[ "$(find evidence results -type f -not -path 'evidence/browser-*' -print0 | sort -z | xargs -0 sha256sum | sha256sum)" == "$files_before" ]] || die "FAILED: the $kind part changed a file"
    echo "ok     $service, $kind: every file of the evidence and the results is as it was before"
    { web logs --no-color; saw; } > "$out/$service/$kind-services.txt" 2>&1
    cat "$work/$own-$service-"*/credential "$work/tls/credential" > "$work/canaries" 2>/dev/null || true
    [[ -s "$work/canaries" ]] || die 'There is no made-up credential to search for'
    ! grep -rqFf "$work/canaries" "$out" || die 'FAILED: a made-up credential is in what this check wrote'
    ! grep -qE 'angle of attack|Approve the|Explain the' "$out/$service/$kind-services.txt" || die 'FAILED: the words of a request are in a log'
    echo "ok     $service, $kind: no made-up credential is in a page, log or screenshot, and no words of a request are in a log"
    web rm --stop --force "$service" >/dev/null 2>&1
)

case $mode in
    recorded) check acceptance web 8080;;
    assistant)
        # through SERVICE PORT: one proxy, with a gateway of its own that has answered nobody else.
        through() {
            project=$project-$1
            gateway() { web logs --no-color --no-log-prefix copilot-fake; }
            web up --detach --wait copilot-fake >/dev/null 2>&1 || die 'The made-up answers were not served'
            check assistant "$1" "$2"
            gateway > "$out/$1/gateway.txt"
            [[ $(grep -c '"sent":true' "$out/$1/gateway.txt") == "$(cat "$out/$1/sent.txt")" ]] || die 'The gateway asked more or less often than the page'
            echo 'ok     the gateway asked once for each request of the page'
            [[ $(grep -c '"outcome":"cancelled"' "$out/$1/gateway.txt") == 1 ]] || die 'The gateway did not learn that the page gave up'
            echo 'ok     giving up in the page ends the request in the gateway'
            web logs copilot-fake "$1" > "$work/$1.log"
            grep -q '"outcome":"answered"' "$work/$1.log" || die 'There is no log to search'
            ! grep -iE 'degrees|fake (slow|forged)|Explain|instructions|credential' "$work/$1.log" || die 'Words of a request are in a log'
            echo 'ok     no word of a request is in a log'
            web rm --stop --force copilot-fake >/dev/null 2>&1
            check assistant "$1" "$2" without
        }
        running=() broken=()
        (trap - EXIT; through web 8080) > "$work/web.txt" 2>&1 & running+=($!)
        (trap - EXIT; through dev 5173) > "$work/dev.txt" 2>&1 & running+=($!)
        for name in web dev; do
            wait "${running[0]}" || broken+=("$name")
            running=("${running[@]:1}")
            cat "$work/$name.txt"
        done
        [[ ${#broken[@]} == 0 ]] || die "FAILED: ${broken[*]}";;
    live) check acceptance web 8080; check acceptance dev 5173;;
    isolated)
        for service in 'web 8080 keyboard' 'dev 5173 pointer'; do
            read -r name port how <<< "$service"
            if [[ "${2:-}" != requests ]]; then
                before=$(scripts/db.sh fingerprint)
                check acceptance "$name" "$port"
                [[ "$(scripts/db.sh fingerprint)" == "$before" ]] || die 'Reading and comparing changed a record'
                echo 'ok     every table of the database is as it was before'
                terminal "$out/$name" & answering=$!
                check decisions "$name" "$port" "$how"
                kill "$answering" 2>/dev/null || true
                nothing_launched
            fi
            rehearse "$name" "$port" "$how" rehearsal
            rehearse "$name" "$port" "$how" live
        done;;
    demo)
        terminal "$out/web" & answering=$!
        check demo web 8080
        kill "$answering" 2>/dev/null || true
        nothing_launched
        film=$films/$(basename "$out" | sed 's/^browser/workbench-demo/')
        mkdir "$film"
        cp "$out/source.txt" "$out/web/"{workbench-demo.webm,captions.vtt,storyboard.md,cards.md,contact-sheet.webp,demo.json,demo.txt} "$film"
        cmp "$out/web/workbench-demo.webm" "$film/workbench-demo.webm"
        (cd "$film" && sha256sum -- * > SHA256SUMS && sha256sum --check SHA256SUMS)
        echo "The film is in $film";;
    outcomes)
        scripts/test-worker.sh > "$out/test-worker.txt" 2>&1 < /dev/null & worker_test=$!
        # Its own project name, from which the network of its API follows.
        EC_API_NETWORK="ec-worker-check-${worker_test}_localhost"
        for _ in {1..600}; do
            healthy=$(docker ps --quiet --filter "name=^ec-worker-check-$worker_test-api-1\$" --filter health=healthy)
            [[ -z "$healthy" ]] || break
            kill -0 "$worker_test" 2>/dev/null || die "scripts/test-worker.sh ended early. See ${out#"$root"/}/test-worker.txt"
            sleep 1
        done
        failed=0
        check outcomes web 8080 || failed=1
        web down >/dev/null 2>&1
        code=0
        wait "$worker_test" || code=$?
        docker network rm "$EC_API_NETWORK" >/dev/null 2>&1 || true
        worker_test=
        cat "$out/test-worker.txt"
        echo "scripts/test-worker.sh exit $code"
        [[ $failed == 0 && $code == 0 ]] || die 'FAILED';;
esac
echo "PASS: workbench in a browser, $mode. The real solver was not run. Written to ${out#"$root"/}"
