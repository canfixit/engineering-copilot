#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Go through Review & Execute in a real browser, from a new project to a launch that nobody
# approves, through nginx and then through the development server. Everything is made for this run
# and removed after it: images, containers, networks, an empty database and a stub solver.
# The real solver is never started, and this script types no approval, not even for the stub.
# Usage: scripts/test-workflow.sh
#
# Writes the checks, every command with its exit status, the writes of the page and screenshots
# to a new directory, evidence/workflow-*. After a failure it also has the database, the logs
# and the complete files of each execution.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
[[ $# == 0 ]] || die 'Usage: scripts/test-workflow.sh'
command -v script >/dev/null || die 'This test needs the "script" command from util-linux.'
cd "$root"
# The same as in test-browser.sh. About 1 GB to download.
browser=mcr.microsoft.com/playwright@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f
docker image inspect "$browser" >/dev/null 2>&1 || die "The browser image is missing. Run: docker pull $browser"
base=$(image_id "$OPENFOAM_IMAGE")
work=$(mktemp -d)
name=$(unique ec-workflow)
export COMPOSE_PROJECT_NAME=$name COMPOSE_ENV_FILES="$work/env" API_PORT=0 API_IMAGE_TAG=$name
export WEB_IMAGE_TAG=$name WEB_PORT=0 WEB_DEV_PORT=0 EC_API_NETWORK="${name}_localhost"
export POSTGRES_DB=engineering_copilot  # The name in sql(), whatever is exported in the terminal.
stub=engineering-copilot/stub-worker:$name
web=(docker compose --project-name "$name-web" -f compose.web.yaml --profile dev)
web() { "${web[@]}" "$@"; }
# The installation of the person who runs this. Looked at, to show that it is left alone.
installed() {
    docker ps --quiet --no-trunc --filter label=com.docker.compose.project=engineering-copilot
    docker ps --quiet --no-trunc --filter label=com.docker.compose.project=engineering-copilot-web
}
mapfile -t installation < <(installed | sort)
out=$(new_dir evidence/workflow)
ids="$work/ids"; touch "$ids" "$work/started"

pass() { echo "ok     $*"; }
is() { [[ "$2" == "$3" ]] || die "FAILED $1: expected '$3', found '$2'"; pass "$1"; }
# run COMMAND...: a command of the workflow, with a line about how it ended.
run() {
    local code=0
    "$@" || code=$?
    printf '%s\t%s\n' "$code" "$*" >> "$out/commands.tsv"
    return "$code"
}
sql() { docker compose exec -T db psql -X -U postgres -d engineering_copilot -qAt -v ON_ERROR_STOP=1 -c "$1"; }

cleanup() {
    local status=$? id dir
    trap - EXIT
    set +e
    if [[ -z "$claimed" ]]; then
        rm -rf -- "$work"
        rmdir -- "$out"
        exit "$status"
    fi
    jobs -p | xargs -r kill 2>/dev/null
    docker rm --force "$name-browser" >/dev/null 2>&1
    sort -u -o "$ids" "$ids"
    if [[ $status != 0 ]]; then
        docker compose logs --no-color > "$out/services.log" 2>&1
        web logs --no-color >> "$out/services.log" 2>&1
        docker compose exec -T db pg_dump -U postgres --format=custom engineering_copilot > "$out/database.dump" 2>/dev/null
        echo "Kept for review: ${out#"$root"/}"
    fi
    # Only what this run created.
    while read -r id; do
        docker rm --force "ec-solver-$id" >/dev/null 2>&1
        dir=$(execution_dir "$id") && [[ -d "$dir" ]] || continue
        # The meshes are large, and any run of prepare makes them again.
        [[ $status != 0 ]] || rm -rf -- "$dir/prepared"
        mkdir -p "$out/executions"
        mv -- "$dir" "$out/executions/"
    done < "$ids"
    web down >/dev/null 2>&1
    docker compose --profile worker down --volumes --remove-orphans >/dev/null 2>&1
    docker image rm "$stub" "engineering-copilot/api:$name" "engineering-copilot/web:$name" "engineering-copilot/web-dev:$name" >/dev/null 2>&1
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
claim "$name"

{
    echo "commit $(git rev-parse HEAD)"
    echo "tree $(git rev-parse 'HEAD^{tree}')"
    echo "modified files:"; git status --porcelain
    echo "browser $browser"
    echo "replaced OpenFOAM image $base"
    echo "project and image tags $name"
} > "$out/source.txt"

# --- Isolation, before anything is written ---

scripts/app.sh init >/dev/null
docker compose --profile worker config --format json > "$work/config.json"
web config --format json > "$work/web.json"
python3 -I - "$work/config.json" "$work/web.json" "$COMPOSE_PROJECT_NAME" <<'PY' || die 'FAILED: the configuration is not isolated'
import json, sys
app, web = (json.load(open(path)) for path in sys.argv[1:3])
project = sys.argv[3]
assert app["name"] == project and web["name"] == project + "-web"
assert [v["name"] for v in app["volumes"].values()] == [project + "_db-data"]
assert all(n["name"].startswith(project + "_") for n in app["networks"].values())
assert [n["name"] for n in web["networks"].values()] == [project + "_localhost"]
published = {}
for name, service in {**app["services"], **web["services"]}.items():
    for port in service.get("ports", []):
        assert port["host_ip"] == "127.0.0.1" and port["published"] == "0", (name, port)
        published[name] = port["target"]
    assert "docker.sock" not in json.dumps(service), name
    assert not service.get("privileged") and service["cap_drop"] == ["ALL"], name
assert published == {"api": 8000, "web": 8080, "dev": 5173}, published
PY
pass 'projects, volume, networks, image tags and ports belong to this run only, and no service has the Docker socket'

run docker build -q -t "$stub" --build-arg "BASE=$OPENFOAM_IMAGE" --build-arg MODE=converged tests/fixtures/stub-worker >/dev/null
# From here on by its ID, so that no other image can take its place.
OPENFOAM_IMAGE=$(image_id "$stub"); export OPENFOAM_IMAGE
[[ $(docker image inspect --format '{{index .Config.Labels "engineering-copilot.stub-solver"}}' "$OPENFOAM_IMAGE") == true &&
   "$OPENFOAM_IMAGE" != "$base" ]] && sandbox "$OPENFOAM_IMAGE" grep -q 'STUB SOLVER' /usr/bin/simpleFoam ||
    die 'Stub image not confirmed. Nothing was run.'
echo "stub $OPENFOAM_IMAGE" >> "$out/source.txt"
pass "the solver is the stub, fixed by its image ID"

run scripts/app.sh build >/dev/null 2>&1 || die 'The API image was not built'
run "${web[@]}" build web dev >/dev/null 2>&1 || die 'The workbench images were not built'
run scripts/app.sh up >/dev/null 2>&1 || die 'The API did not start'
is 'the database is on the volume of this run' \
    "$(docker inspect --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{end}}{{end}}' "$(docker compose ps --quiet db)")" "${COMPOSE_PROJECT_NAME}_db-data"
scripts/db.sh fingerprint > "$out/records-before.txt"
is 'and holds no project, proposal, execution or run' \
    "$(grep -cE '^(projects|simulation_cases|proposals|approvals|executions|execution_authorisations|simulation_runs|idempotency_keys)\|0\|' "$out/records-before.txt")" 8

docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    "engineering-copilot/web-dev:$name" cat node_modules/axe-core/axe.min.js > "$work/axe.min.js"
# Which containers are started from now on, to see the image of every launcher.
docker events --filter type=container --filter event=start \
    --format '{{.Actor.Attributes.name}} {{.Actor.Attributes.image}}' > "$work/started" &

# --- What a person does at a terminal ---

# Each is a fixed command for one execution of this run. None can answer the approval prompt.
step() { # step NAME [execution id]
    local id=${2:-} dir log
    if [[ -n "$id" ]]; then
        dir=$(execution_dir "$id") || return
        [[ "$(sql "SELECT count(*) FROM executions WHERE id = '$id'")" == 1 ]] || die "Not an execution of this run: $id"
        echo "$id" >> "$ids"
    fi
    case "$1" in
        fingerprint) scripts/db.sh fingerprint;;
        plan-sha256) sha256sum "$dir/plan.json" | cut -d' ' -f1;;
        launched) [[ ! -d "$dir/run" ]] || find "$dir/run" -name approval.json -o -name simpleFoam.log -o -name exit.json;;
        prepare) run scripts/worker.sh prepare "$id";;
        run-without-terminal) run scripts/worker.sh run "$id";;
        launcher-directly) run scripts/run-case.sh --execution "$id" "$(sql "SELECT r.angle_of_attack_deg::int FROM executions e JOIN case_revisions r ON r.id = e.revision_id WHERE e.id = '$id'")";;
        *) die "Unknown step: $1";;
    esac
} </dev/null 2>&1

# The worker in a terminal of its own, whose keyboard is held open and never used.
open_terminal() { # open_terminal ID
    local log="$out/terminal-$1.log"
    execution_dir "$1" >/dev/null
    echo "$1" >> "$ids"
    mkfifo "$work/keyboard"
    script -qefc "scripts/worker.sh run $1" /dev/null < "$work/keyboard" > "$log" 2>&1 & terminal=$!
    exec 8> "$work/keyboard"
    rm -- "$work/keyboard"
    for _ in {1..600}; do
        ! grep -q 'to approve this case only' "$log" || { cat "$log"; return 0; }
        kill -0 "$terminal" 2>/dev/null || { close_terminal "$1"; return; }
        sleep .2
    done
    cat "$log"; return 1
}
close_terminal() { # close_terminal ID: nobody answers, as if the window were closed
    local code=0
    exec 8>&-
    wait "$terminal" || code=$?
    printf '%s\t%s\n' "$code" "scripts/worker.sh run $1 (in a terminal, never answered)" >> "$out/commands.tsv"
    cat "$out/terminal-$1.log"
    return "$code"
}

# --- The browser, once for each proxy ---

# check NAME SERVICE PORT: the browser shares the network of the service, so that the page has
# the address 127.0.0.1, the only one its proxy accepts. It has no Docker access: it leaves the
# name of a step in a directory, and gets its output and exit status there.
check() {
    local steps="$work/$1" n=1 code asked id container
    web up --detach --wait "$2" >/dev/null 2>&1 || die "The service $2 did not start"
    mkdir "$steps" "$out/$1"
    echo "== $1"
    container=$(docker run --detach --name "$name-browser" --network "container:$(web ps --quiet "$2")" --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user "$(id -u):$(id -g)" --init --shm-size=512m --env HOME=/tmp \
        --tmpfs /tmp:rw,nosuid,nodev,size=512m \
        --mount "type=bind,src=$root/frontend,dst=/app,readonly" \
        --mount "type=bind,src=$work/axe.min.js,dst=/axe/axe.min.js,readonly" \
        --mount "type=bind,src=$steps,dst=/host" \
        --mount "type=bind,src=$out/$1,dst=/out" \
        "$browser" node /app/tests/browser/workflow.ts "$1" "http://127.0.0.1:$3" /out /host)
    docker logs --follow "$container" 2>&1 | tee "$out/$1/checks.txt" & local printing=$!
    while [[ -n "$(docker ps --quiet --no-trunc --filter "id=$container")" ]]; do
        [[ -f "$steps/$n.ask" ]] || { sleep .1; continue; }
        read -r asked id < "$steps/$n.ask"
        code=0
        # Not in a subshell, which would lose the keyboard of the terminal.
        case "$asked" in
            open-terminal) open_terminal "$id" > "$steps/$n.out" 2>&1 || code=$?;;
            close-terminal) close_terminal "$id" > "$steps/$n.out" 2>&1 || code=$?;;
            *) (trap - EXIT; step "$asked" "$id") > "$steps/$n.out" || code=$?;;
        esac
        echo "$code" > "$steps/$n.tmp"
        mv "$steps/$n.tmp" "$steps/$n.exit"
        n=$((n + 1))
    done
    wait "$printing" || true
    code=$(docker inspect --format '{{.State.ExitCode}}' "$container")
    docker rm "$container" >/dev/null
    printf '%s\t%s\n' "$code" "workflow.ts $1 http://127.0.0.1:$3" >> "$out/commands.tsv"
    [[ "$code" == 0 ]] || failed+=("$1")
}
failed=()
check nginx web 8080
check Vite dev 5173

# --- What is left, seen from the host ---

scripts/db.sh fingerprint > "$out/records-after.txt"
is 'no attempt ever got past the launcher' \
    "$(sql "SELECT string_agg(DISTINCT to_status, ' ' ORDER BY to_status) FROM execution_events")" \
    'AUTHORISED AWAITING_EXECUTION_APPROVAL CANCELLED CLAIMED LAUNCHING PREPARING QUEUED REJECTED'
is 'no run is recorded' "$(sql 'SELECT count(*) FROM simulation_runs')" 0
is 'only the worker claimed and launched, and it decided nothing' \
    "$(sql "SELECT count(*) FROM execution_events WHERE (actor = 'ec_worker') <> (to_status IN ('AWAITING_EXECUTION_APPROVAL', 'CLAIMED', 'LAUNCHING') OR detail->>'code' = 'typed_approval_not_given')")" 0
sort -u -o "$ids" "$ids"
sleep 1
grep -F -f <(sed 's/^/ec-solver-/' "$ids") "$work/started" > "$out/launchers.txt" || true
is 'one launcher for each proxy, and only in the image of the stub' \
    "$(wc -l < "$out/launchers.txt") $(cut -d' ' -f2 "$out/launchers.txt" | sort -u)" "2 $OPENFOAM_IMAGE"
while read -r id; do
    [[ -z "$(docker ps --all --quiet --filter "name=^ec-solver-$id\$")" ]] || die "A launcher is left: $id"
    dir=$(execution_dir "$id")
    [[ ! -e "$dir/run/approval.json" && ! -e "$dir/run/simpleFoam.log" ]] || die "Something was approved or launched: $id"
done < "$ids"
pass 'no approval, solver log or launcher is left in any execution'
run scripts/worker.sh recover > "$work/recover" 2>&1 || die 'FAILED: scripts/worker.sh recover'
is 'scripts/worker.sh recover finds nothing to recover' "$(cat "$work/recover")" 'No interrupted executions.'
for service in api web dev; do
    if [[ $service == api ]]; then id=$(docker compose ps --quiet api); else id=$(web ps --quiet "$service"); fi
    is "$service: unprivileged, read-only, no writable mount, no Docker socket" \
        "$(docker inspect --format '{{.HostConfig.Privileged}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}{{range .Mounts}}{{if .RW}} {{.Destination}}{{end}}{{if eq .Source "/var/run/docker.sock"}} socket{{end}}{{end}}' "$id")" 'false true [ALL]'
    # shellcheck disable=SC2016
    is "$service: no solver, no Docker client and no launch script" \
        "$(docker exec "$id" sh -c 'command -v simpleFoam docker; ls -d /usr/bin/simpleFoam /app/scripts /var/run/docker.sock 2>/dev/null; true')" ''
done
git diff --quiet HEAD -- results evidence/examples || die 'FAILED: archived evidence changed'
pass 'archived evidence is unchanged'
if [[ "$(installed | sort)" == "$(printf '%s\n' "${installation[@]}")" ]]; then
    pass "the ${#installation[@]} containers of the installation on this computer still run, unchanged"
else echo '--     the containers of the installation on this computer changed meanwhile, not by this script'; fi
[[ ${#failed[@]} == 0 ]] || die "FAILED: ${failed[*]}"
echo "PASS: workflow in a browser, through both proxies. The real solver was not used, and nothing was approved at a terminal. Written to ${out#"$root"/}"
