#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# An installation with a stub instead of the solver, for docs/execution-demo.md. Every start has a
# name, settings, database, image tags and ports of its own.
#
# Usage: scripts/demo.sh start               make it, and print the directory with its settings
#        scripts/demo.sh clean DIRECTORY     remove it, with the executions that its database planned
#
# "start" writes DIRECTORY/shell, which a terminal has to read before it uses the demonstration. It
# also defines leave_demo, which gives the terminal back the settings that it had before.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
source "$(dirname -- "${BASH_SOURCE[0]}")/disposable.sh"
usage='Usage: scripts/demo.sh start | clean DIRECTORY'
cd "$root"
variables=(COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES API_PORT API_IMAGE_TAG WEB_PORT WEB_IMAGE_TAG OPENFOAM_IMAGE POSTGRES_DB)

# Everything that chooses what the other scripts work on. An exported POSTGRES_DB would otherwise have
# priority over the one in DIRECTORY/env, and remove_executions knows only this name.
settings() {
    export POSTGRES_DB=engineering_copilot
    export COMPOSE_PROJECT_NAME=$name COMPOSE_ENV_FILES="$dir/env" API_PORT=0 API_IMAGE_TAG=$name
    export WEB_PORT=0 WEB_IMAGE_TAG=$name OPENFOAM_IMAGE=engineering-copilot/stub-worker:$name
}

# The settings go last, so that this can be repeated if Docker does not answer.
remove() {
    local image
    EC_API_NETWORK="${name}_localhost" docker compose --project-name "$name-web" -f compose.web.yaml --profile dev down &&
        docker compose --profile worker down --volumes || return 1
    for image in web web-dev api stub-worker; do docker image rm "engineering-copilot/$image:$name" >/dev/null 2>&1 || true; done
    rm -f -- "$dir/env" "$dir/shell" "$dir/root" && rmdir -- "$dir"
}

undo() {
    local status=$?
    trap - EXIT
    [[ $status == 0 ]] || remove >&2 || echo "Not everything was removed. Run: scripts/demo.sh clean $dir" >&2
    exit "$status"
}

start() {
    local base=$OPENFOAM_IMAGE real variable value before=
    [[ "${COMPOSE_PROJECT_NAME:-}" != ec-demo* ]] ||
        die "Nothing was made. This terminal still belongs to $COMPOSE_PROJECT_NAME. Use another, or first run this and then leave_demo:
scripts/demo.sh clean $(dirname "${COMPOSE_ENV_FILES:-}")"
    real=$(image_id "$base")
    name=$(unique ec-demo)
    claim "$name"
    dir=$(existing_dir "${TMPDIR:-/tmp}")/$name
    (umask 077; mkdir "$dir")  # It has passwords.
    for variable in "${variables[@]}"; do
        ! value=$(printenv "$variable") || before+=$(printf 'export %s=%q; ' "$variable" "$value")
    done
    settings
    trap undo EXIT
    echo "$root" > "$dir/root"
    {
        for variable in "${variables[@]}"; do printf 'export %s=%q\n' "$variable" "${!variable}"; done
        echo "leave_demo() { unset demo ${variables[*]}; ${before}unset -f leave_demo; }"
    } > "$dir/shell"
    scripts/app.sh init
    docker build -q -t "$OPENFOAM_IMAGE" --build-arg "BASE=$base" --build-arg MODE=converged tests/fixtures/stub-worker
    [[ $(docker image inspect --format '{{index .Config.Labels "engineering-copilot.stub-solver"}}' "$OPENFOAM_IMAGE") == true &&
       $(image_id "$OPENFOAM_IMAGE") != "$real" ]] && sandbox "$OPENFOAM_IMAGE" grep -q 'STUB SOLVER' /usr/bin/simpleFoam ||
        die 'Stub image not confirmed. Nothing was started.'
    scripts/app.sh build
    scripts/app.sh up
}

clean() {
    dir=$(existing_dir "$1")
    name=$(basename "$dir")
    [[ "$name" =~ ^ec-demo-[0-9]+-[0-9a-f]{8}$ && -f "$dir/env" && -f "$dir/root" ]] ||
        die "Not the directory of a demonstration: $1. Nothing was removed."
    [[ "$(cat "$dir/root")" == "$root" ]] || die "It was started in $(cat "$dir/root"). Clean it up there. Nothing was removed."
    settings
    # Only its database knows which executions are its own.
    docker compose up --detach --wait db && remove_executions || die 'Nothing was removed. Is Docker running?'
    remove || die "Not everything was removed. Run this again: scripts/demo.sh clean $dir"
    echo "Removed $name."
}

case "${1:-} $#" in
    'start 1') start >&2; echo "$dir";;  # Its output is for people, the directory for the terminal.
    'clean 2') clean "$2";;
    *) die "$usage";;
esac
