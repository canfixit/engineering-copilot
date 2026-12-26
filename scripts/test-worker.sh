#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Exercise the whole execution workflow, from request to recorded outcome, including
# refusals, interruption and recovery. A stub replaces the solver: the real one is not in
# the images used here. Uses a Compose project, database and executions of its own.
# Usage: scripts/test-worker.sh [scenario...]   default: all of them
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
all=(killed converged unconverged failed refused tampered interrupted slept outage)  # Longest first.
scenarios=("${@:-${all[@]}}")
for scenario in "${scenarios[@]}"; do
    [[ " ${all[*]} " == *" $scenario "* ]] || die "Unknown scenario $scenario. Known: ${all[*]}"
done
command -v script >/dev/null || die 'This test needs the "script" command from util-linux.'
cd "$root"
work=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ec-worker-check-$$" COMPOSE_ENV_FILES="$work/env" API_PORT=0
touch "$work/ids"
cleanup() {
    local status=$? id
    trap - EXIT
    # Only what this run created: its scenarios, containers, database and executions.
    jobs -p | xargs -r kill 2>/dev/null || true
    while read -r id; do
        docker rm --force "ec-solver-$id" >/dev/null 2>&1 || true
    done < "$work/ids"
    [[ $status == 0 ]] || docker compose logs --tail 20 || true
    docker compose --profile worker down --volumes --remove-orphans >/dev/null 2>&1 || true
    while read -r id; do rm -rf -- "$(execution_dir "$id")"; done < "$work/ids"
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT

base=$(image_id "$OPENFOAM_IMAGE")
stub_image() { # stub_image MODE: build it, prove that it is a stub, print its tag
    local tag=engineering-copilot/stub-worker:$1
    docker build -q -t "$tag" --build-arg "BASE=$OPENFOAM_IMAGE" --build-arg "MODE=$1" \
        "$root/tests/fixtures/stub-worker" >/dev/null
    [[ $(docker image inspect --format '{{index .Config.Labels "engineering-copilot.stub-solver"}}' "$tag") == true &&
       $(image_id "$tag") != "$base" ]] && sandbox "$tag" grep -q 'STUB SOLVER' /usr/bin/simpleFoam ||
        die 'Stub image not confirmed. Nothing was run.'
    echo "$tag"
}

api() { docker compose exec -T api python - "$@" < backend/tests/execution_client.py; }
worker() { scripts/worker.sh "$@"; }
sql() { docker compose exec -T db psql -X -U postgres -d engineering_copilot -qAt -v ON_ERROR_STOP=1 -c "$1"; }
ok() { echo "ok     $scenario: $*  [${SECONDS}s]"; }
fail() { echo "FAILED $scenario: $*"; [[ ! -f "${log:-}" ]] || tail -n 40 "$log"; exit 1; }
is() { [[ "$2" == "$3" ]] || fail "$1: expected '$3', found '$2'"; ok "$1"; }

# until_true SECONDS COMMAND...
until_true() {
    local end=$((SECONDS + $1)); shift
    until "$@"; do (( SECONDS < end )) || return 1; sleep .2; done
}

# ready ANGLE: a queued execution of its own configuration, in $id and $dir.
request() { id=$(api new "$scenario" "$1"); echo "$id" >> "$work/ids"; dir=$(execution_dir "$id"); }
ready() {
    request "$1"
    log="$work/$scenario.prepare.log"
    worker prepare "$id" > "$log" 2>&1 || fail 'preparation'
    is 'plan waits for a decision' "$(api state "$id")" 'AWAITING_EXECUTION_APPROVAL - synthetic no-run'
    [[ "$(api authorise "$id")" == QUEUED ]] || fail 'authorise and queue'
}

# terminal NAME ANSWER [AFTER]: run the worker in a pseudo-terminal, type ANSWER at the
# prompt and, once the stub is running, send AFTER. Sets $log.
terminal() {
    log="$work/$scenario.$1.log"
    : > "$log"
    {
        until_true 60 grep -q 'to approve this case only\|No execution is queued\|Not launched' "$log" || true
        printf '%s\n' "$2"
        if [[ -n "${3:-}" ]]; then until_true 30 grep -q '^Time = 1' "$log" || true; printf '%b' "$3"; fi
        sleep 1
    } | script -qfec "echo \$\$ > '$log.pid'; exec scripts/worker.sh run $id" /dev/null >>"$log" 2>&1 || true
}
# late_launcher NAME MESSAGE: start run-case.sh by hand, which must refuse with MESSAGE.
late_launcher() {
    log="$work/$scenario.$1.log"
    if { echo 'RUN 5'; sleep 3; } | script -qfec "scripts/run-case.sh --execution $id 5" /dev/null > "$log" 2>&1; then
        fail 'the launcher ran'
    fi
    grep -q "$2" "$log" || fail 'refused for another reason'
}
evidence_kept() {
    api artifacts "$id" | (cd "$dir" && sha256sum --check --quiet --strict) || fail 'recorded hashes differ'
    ok 'every recorded file is kept, with its hash'
}

scenario_converged() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:converged
    ready 5
    # Two workers at once, both answered. One claims the execution, the other finds nothing.
    terminal other 'RUN 5' & local other=$!
    terminal run 'RUN 5'
    wait "$other" || true
    is 'one of two workers claims it' "$(cat "$work/$scenario".{other,run}.log | grep -c '^Claimed execution')" 1
    is outcome "$(api state "$id")" 'COMPLETED solver_exited synthetic run converged'
    is history "$(api events "$id")" \
        'PREPARING AWAITING_EXECUTION_APPROVAL AUTHORISED QUEUED CLAIMED LAUNCHING RUNNING COMPLETED'
    grep -q 'STUB SOLVER' "$dir/run/simpleFoam.log" || fail 'the stub did not run'
    grep -q "$(sha256sum "$dir/plan.json" | cut -d' ' -f1)" "$dir/run/approval.json" || fail 'approval not bound to the plan'
    ok 'typed approval bound to the plan'
    evidence_kept
    terminal again 'RUN 5'
    grep -q 'No execution is queued' "$log" || fail 'a finished execution was offered again'
    ok 'cannot be launched twice'
    echo "$id" > "$work/converged.id"
}

scenario_unconverged() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:unconverged
    ready 0
    terminal run 'RUN 0'
    is outcome "$(api state "$id")" 'COMPLETED solver_exited synthetic run not_converged'
    evidence_kept
    echo "$id" > "$work/unconverged.id"
}

scenario_failed() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:fail
    ready 0
    terminal run 'RUN 0'
    is outcome "$(api state "$id")" 'FAILED solver_failed synthetic run not_assessable'
    evidence_kept
}

# Nothing is launched in any of these.
scenario_refused() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:converged
    ready 5
    log="$work/$scenario.pipe.log"
    if worker run "$id" </dev/null >"$log" 2>&1; then fail 'ran without a terminal'; fi
    grep -q 'Interactive approval required' "$log" || fail 'no terminal'
    is 'without a terminal it stays queued' "$(api state "$id")" 'QUEUED - synthetic no-run'
    late_launcher direct 'No authorisation.json'
    [[ ! -e "$dir/run" ]] || fail 'a run directory was made'
    ok 'run-case.sh alone cannot launch it'
    terminal run 'yes'
    is 'wrong phrase' "$(api state "$id")" 'CANCELLED typed_approval_not_given synthetic no-run'
    [[ ! -e "$dir/run/approval.json" && ! -e "$dir/run/simpleFoam.log" ]] || fail 'something was launched'
    ok 'nothing was launched'
    local first=$id
    id=$(api again "$first"); echo "$id" >> "$work/ids"
    [[ "$id" != "$first" ]] || fail 'the retry reused the execution'
    is 'a retry starts from nothing' "$(api state "$id")" 'PREPARING - - no-run'
}

scenario_tampered() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:converged
    ready 5
    echo '// edited' >> "$dir/prepared/aoa5/system/fvSolution"
    terminal run 'RUN 5'
    is 'changed input' "$(api state "$id")" 'FAILED revalidation_failed synthetic no-run'
    [[ ! -e "$dir/run" ]] || fail 'the launcher ran'
    ok 'launcher never started'
}

# The computer sleeps after the checks and before the launcher starts. By the time the old
# worker continues, recovery has closed its execution.
scenario_slept() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:converged
    ready 5
    database() { docker compose --progress quiet run --rm --no-deps -T worker "$@" </dev/null 2>"$log"; }
    local token
    token=$(database claim --worker sleeper --only "$id" | sed -n 's/^token=//p')
    database launch --id "$id" --token "$token" --image "$(image_id "$OPENFOAM_IMAGE")" \
        --limits="${SOLVER_LIMITS[*]}" > "$dir/authorisation.json" || fail 'launch checks'
    expire
    # Docker answers everything except the question whether the solver still runs.
    mkdir "$work/shim"
    printf '#!/bin/sh\n[ "$1 $2" = "ps --quiet" ] && exit 1\nexec %s "$@"\n' "$(command -v docker)" > "$work/shim/docker"
    chmod +x "$work/shim/docker"
    log="$work/$scenario.recover.log"
    if PATH="$work/shim:$PATH" worker recover > "$log" 2>&1; then fail 'recovered without knowing'; fi
    grep -q 'Docker does not answer' "$log" || fail 'Docker outage'
    is 'nothing is recorded while Docker is unavailable' "$(api state "$id")" 'LAUNCHING - synthetic no-run'
    recovering
    is 'closed by recovery' "$(api state "$id")" 'FAILED refused_before_launch synthetic no-run'
    late_launcher late 'File exists'
    [[ ! -e "$dir/run/approval.json" && ! -e "$dir/run/simpleFoam.log" ]] || fail 'something was launched'
    ok 'the late launcher refuses'
}

scenario_interrupted() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:slow
    ready 5
    terminal run 'RUN 5' '\003'
    is 'Ctrl-C' "$(api state "$id")" 'FAILED interrupted synthetic run not_assessable'
    [[ -z "$(docker ps --quiet --filter "name=^ec-solver-$id\$")" ]] || fail 'the container still runs'
    evidence_kept
}

running() { [[ "$(api state "$id")" == RUNNING* ]]; }
scenario_killed() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:slow
    ready 5
    terminal run 'RUN 5' & local session=$!
    log="$work/$scenario.run.log"
    until_true 90 running || fail 'never RUNNING'
    ok 'RUNNING while the solver runs'
    kill -KILL "$(cat "$log.pid")"
    wait "$session" || true
    is 'state after the kill' "$(api state "$id")" 'RUNNING - synthetic no-run'
    recovering
    grep -q 'No interrupted executions' "$log" || fail 'recovered before the claim expired'
    ok 'recovery waits for the claim to expire'
    expire
    if [[ -n "$(docker ps --quiet --filter "name=^ec-solver-$id\$")" ]]; then
        recovering
        grep -q 'Left alone' "$log" || fail 'touched an execution whose solver still runs'
        ok 'left alone while its container runs'
        docker kill "ec-solver-$id" >/dev/null
        until_true 20 gone || fail 'the container is still there'
    fi
    recovering
    is 'recorded as failed' "$(api state "$id" | cut -d' ' -f1,3-)" 'FAILED synthetic run not_assessable'
    evidence_kept
    recovering
    grep -q 'No interrupted executions' "$log" || fail 'recovered twice'
    terminal again 'RUN 5'
    grep -q 'No execution is queued' "$log" || fail 'a lost execution was offered again'
    ok 'never launched again'
}

running() { [[ "$(api state "$id")" == RUNNING* ]]; }
# Two minutes pass. Only the superuser of this throwaway database can pretend that.
expire() {
    sql "SET session_replication_role = replica;
         UPDATE executions SET heartbeat_at = heartbeat_at - interval '10 minutes' WHERE id = '$id'" >/dev/null
}
gone() { [[ -z "$(docker ps --all --quiet --filter "name=^ec-solver-$id\$")" ]]; }
recovering() {
    log="$work/$scenario.recover.log"
    worker recover > "$log" 2>&1 || fail 'recover'
}

scripts/app.sh init >/dev/null
scripts/app.sh build >/dev/null 2>&1 & build=$!
for mode in converged unconverged fail slow; do stub_image "$mode" >/dev/null; done
wait "$build"
scripts/app.sh up >/dev/null 2>&1

# Independent of each other, so several run at a time. Meshing keeps a
# processor busy, so more than half of them would only slow each other down.
limit=$(( $(nproc) / 2 )); (( limit >= 2 )) || limit=2
pids=()
together=()
for scenario in "${scenarios[@]}"; do [[ "$scenario" == outage ]] || together+=("$scenario"); done
for scenario in "${together[@]}"; do
    while (( $(jobs -rp | wc -l) >= limit )); do sleep .3; done
    ("scenario_$scenario") > "$work/$scenario.out" 2>&1 &
    pids+=($!)
done
status=0
for i in "${!pids[@]}"; do
    wait "${pids[$i]}" || status=1
    cat "$work/${together[$i]}.out"
done
[[ $status == 0 ]] || die 'FAILED'

# On its own, because it stops the database that all scenarios share. The solver finishes,
# but nothing can be recorded until PostgreSQL is back.
scenario_outage() {
    export OPENFOAM_IMAGE=engineering-copilot/stub-worker:converged
    ready 5
    log="$work/$scenario.run.log"; : > "$log"
    {
        until_true 60 grep -q 'to approve this case only' "$log" || true
        docker compose stop db >/dev/null 2>&1
        echo 'RUN 5'
        sleep 1
    } | script -qfec "scripts/worker.sh run $id" /dev/null >> "$log" 2>&1 || true
    grep -q 'Provenance was not written' "$log" || fail 'the outage was not noticed'
    local before; before=$(cd "$dir" && find run assessment -type f -exec sha256sum {} +)
    docker compose up --detach --wait db >/dev/null 2>&1
    expire
    recovering
    is 'finished run recovered, not repeated' "$(api state "$id")" 'COMPLETED solver_exited synthetic run converged'
    (cd "$dir" && sha256sum --check --quiet --strict <<< "$before") || fail 'recovery changed evidence'
    evidence_kept
}
if [[ " ${scenarios[*]} " == *' outage '* ]]; then
    scenario=outage; (scenario_outage) || die 'FAILED'
fi

if [[ -f "$work/unconverged.id" && -f "$work/converged.id" ]]; then
    scenario=comparison; log=
    compared=$(api compare "$(cat "$work/unconverged.id")" "$(cat "$work/converged.id")")
    [[ "$compared" == withheld*'not CFD'* ]] || fail "$compared"
    ok 'stub results are never compared'
    # compare_exit CODE TEXT EXECUTION EXECUTION: the helper must agree, and show no values.
    compare_exit() {
        local code=0
        log="$work/comparison.log"
        scripts/compare-executions.sh --wait --timeout 1 "$3" "$4" > "$log" 2>&1 || code=$?
        [[ $code == "$1" ]] && grep -q "$2" "$log" && ! grep -qE 'C[ld]:' "$log" || fail "helper: exit $code"
        ok "helper: $2"
    }
    first=$(cat "$work/unconverged.id"); second=$(cat "$work/converged.id")
    compare_exit 5 'Comparison: withheld' "$first" "$second"
    id=$(api again "$first"); echo "$id" >> "$work/ids"
    compare_exit 3 'Not finished after 1 seconds' "$second" "$id"
    api cancel "$id" >/dev/null
    compare_exit 4 'CANCELLED' "$second" "$id"
fi
echo 'PASS: execution workflow behaves as documented. The real solver was not used.'
