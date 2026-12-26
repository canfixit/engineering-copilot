#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Execution worker: the host-side coordinator. It is the only part of the application
# that starts containers, and it starts only the ones named in this file and in
# generate-mesh.sh and run-case.sh. See docs/execution.md.
#
# Usage: scripts/worker.sh prepare [execution id]   mesh one requested execution, no solver
#        scripts/worker.sh run [execution id]       launch one queued execution, from a terminal
#        scripts/worker.sh recover                  record how interrupted executions ended
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/worker.sh prepare [execution id] | run [execution id] | recover'
command=${1:-}; only=()
case "$command" in
    prepare|run)
        [[ $# -le 2 ]] || die "$usage"
        if [[ $# == 2 ]]; then execution_dir "$2" >/dev/null; only=(--only "$2"); fi;;
    recover) [[ $# == 1 ]] || die "$usage";;
    *) die "$usage";;
esac
cd "$root"
[[ -f "${COMPOSE_ENV_FILES:-.env}" ]] || die 'No settings file. Run scripts/app.sh init and up first.'
[[ -n "$(docker compose ps --quiet --status running db)" ]] || die 'The database is not running. Run scripts/app.sh up first.'
mkdir -p evidence/executions
worker="worker-$(date -u +%Y%m%dT%H%M%SZ)-$$"

# One database step, in a container without Docker access. It gets no terminal input, so
# it cannot swallow the typed approval.
database() { docker compose --progress quiet run --rm --no-deps -T worker "$@"; }
step() { database "$@" 9>&- </dev/null; }

# Read the claim that a step printed. Every value is checked before it is used.
read_claim() {
    local key value
    id='' token='' angle='' image='' status=''
    while IFS='=' read -r key value; do
        case "$key" in id) id=$value;; token) token=$value;; angle) angle=$value;; image) image=$value;; status) status=$value;; esac
    done <<< "$1"
    [[ -n "$id" ]] || return 1
    dir=$(execution_dir "$id"); execution_dir "$token" >/dev/null
    [[ "$angle" =~ ^[05]$ && "$image" =~ ^(sha256:[0-9a-f]{64})?$ ]] || die 'Unusable claim.'
    held=(--id "$id" --token "$token")
}

# Facts for the plan. Launch compares the image and limits again. The rest is a record: the
# plan binds code by content, so a new commit alone changes nothing.
host_facts() {
    local application
    application=$(docker compose --profile worker config --images worker)
    application=$(docker image inspect --format '{{.Id}}' "$application" 2>/dev/null || echo unknown)
    facts=(--image "$1" --application-image "$application" --limits="${SOLVER_LIMITS[*]}"
           --commit "$(git rev-parse HEAD 2>/dev/null || echo unknown)"
           --modified-files "$(git status --porcelain 2>/dev/null | wc -l)")
}

# The monitor lives exactly as long as the write end of its pipe, descriptor 9. Only this
# shell keeps that open, so every other command gets 9>&-. If this script is killed, the
# heartbeat stops and the claim expires.
start_monitor() { exec 9> >(database monitor "${held[@]}" >/dev/null); }
stop_monitor() { exec 9>&-; }

# save FILE COMMAND...: write a new file completely or not at all, never over another. The
# incomplete file stays outside the evidence, which provenance lists while it is written.
save() {
    local file=$1 partial="$root/evidence/executions/.$id.$worker.partial"; shift
    [[ ! -e "$file" ]] || die "$file already exists."
    "$@" > "$partial" || { rm -f -- "$partial"; return 1; }
    mv -n -- "$partial" "$file"
}

# If Docker does not answer, nothing is known, and nothing may be recorded.
container_running() {
    local found
    found=$(docker ps --quiet --filter "name=^ec-solver-$id\$") ||
        die "Docker does not answer. Nothing was recorded for $id. Run scripts/worker.sh recover later."
    [[ -n "$found" ]]
}

# Assess and record whatever the launcher left behind. Never starts a solver.
record() { # record SUFFIX [finish arguments]
    local suffix=$1; shift
    if [[ -e "$dir/run/exit.json" ]]; then
        mkdir "$dir/assessment$suffix"
        sandbox --name "ec-assess-$id" --workdir /work \
            --mount "type=bind,src=$dir/run,dst=/run-evidence,readonly" \
            --mount "type=bind,src=$dir/assessment$suffix,dst=/work" "$image" \
            python -m validation.assess_run /run-evidence "$angle" 9>&- || echo 'The assessment did not finish.' >&2
    fi
    save "$dir/provenance$suffix.json" step provenance "${held[@]}" --suffix="$suffix" ||
        die "Provenance was not written. Evidence is kept in ${dir#"$root"/}. Run scripts/worker.sh recover later."
    step finish "${held[@]}" --suffix="$suffix" "$@" ||
        die "The outcome was not recorded. Evidence is kept in ${dir#"$root"/}. Run scripts/worker.sh recover later."
    echo "Evidence: ${dir#"$root"/}"
}

prepare() {
    local claim current
    # Fail before claiming anything if the image is missing.
    current=$(image_id "$OPENFOAM_IMAGE")
    claim=$(step claim-preparation --worker "$worker" "${only[@]}")
    read_claim "$claim" || { echo 'No execution is waiting for preparation.'; return; }
    echo "Preparing execution $id. No solver is involved."
    start_monitor
    if ! { mkdir "$dir" &&
           OPENFOAM_IMAGE=$current scripts/generate-mesh.sh --execution "$id" 9>&- &&
           sandbox --mount "type=bind,src=$dir/prepared,dst=/work" "$current" python -m simulation.launch 9>&-; }; then
        stop_monitor
        step fail "${held[@]}" --code preparation_failed --message 'Meshing failed. See prepared/prepare.log.'
        die "Preparation failed. Evidence is kept in ${dir#"$root"/}."
    fi
    stop_monitor
    host_facts "$current"
    save "$dir/plan.json" step plan "${held[@]}" "${facts[@]}" || die "Preparation failed. Evidence is kept in ${dir#"$root"/}."
    echo "Plan: ${dir#"$root"/}/plan.json"
    echo "SHA-256 $(sha256sum "$dir/plan.json" | cut -d' ' -f1)"
    echo 'Review the plan, then authorise and queue it through the API.'
}

run() {
    local claim launcher=0 authorisation
    # Checked here so that nothing is claimed, and again by run-case.sh.
    [[ -t 0 ]] || die 'Interactive approval required. Run this from a terminal.'
    claim=$(step claim --worker "$worker" "${only[@]}")
    read_claim "$claim" || { echo 'No execution is queued.'; return; }
    echo "Claimed execution $id"
    # From here on Ctrl-C reaches the solver container, and this script records the result.
    trap : INT
    start_monitor
    host_facts "$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null || echo "$image-missing")"
    authorisation="$dir/authorisation.json"
    if ! save "$authorisation" step launch "${held[@]}" "${facts[@]}"; then
        stop_monitor
        step fail "${held[@]}" --code launch_refused --message 'The checks before launch did not pass.'
        die "Not launched. Evidence is kept in ${dir#"$root"/}."
    fi
    OPENFOAM_IMAGE=$image scripts/run-case.sh --execution "$id" "$angle" 9>&- || launcher=$?
    # After Ctrl-C the container can outlive the launcher for a moment.
    for _ in {1..30}; do container_running || break; sleep 1; done
    if container_running; then
        echo 'The solver container did not stop. Stopping it.' >&2
        docker stop "ec-solver-$id" >/dev/null || true
        if container_running; then die 'It still runs. Stop it, then run scripts/worker.sh recover.'; fi
    fi
    record '' --launcher-exit "$launcher"
    stop_monitor
}

recover() {
    local stale claim suffix list
    list=$(step stale)
    [[ -n "$list" ]] || { echo 'No interrupted executions.'; return; }
    for stale in $list; do
        dir=$(execution_dir "$stale"); id=$stale
        if container_running; then
            echo "Execution $stale still has a running solver container. Left alone."
            continue
        fi
        claim=$(step take-over --worker "$worker" --id "$stale") || { echo "Execution $stale changed meanwhile. Left alone."; continue; }
        read_claim "$claim" || die 'Unusable claim.'
        if [[ "$status" == FAILED ]]; then
            echo "Execution $id: FAILED. The worker stopped before the launcher started."
            continue
        fi
        # If the old worker only slept, it may still start its launcher. That fails if the run
        # directory exists. A launcher that is already past this point finds the note, and
        # starts no solver.
        mkdir "$dir/run" 2>/dev/null || true
        if [[ ! -e "$dir/run/approval.json" ]]; then
            echo "Closed by recovery, $worker. No solver may start here." > "$dir/run/closed.txt"
        fi
        if container_running; then
            echo "Execution $id: its launcher has just started. Left alone. Run recover again later."
            continue
        fi
        start_monitor
        suffix=-recovery-$(date -u +%Y%m%dT%H%M%SZ)
        record "$suffix"
        stop_monitor
    done
    echo 'Nothing was launched again. A retry needs a new execution and a new authorisation.'
}

"$command"
