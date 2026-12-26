# SPDX-License-Identifier: Apache-2.0
# shellcheck shell=bash
# Shared settings and the container sandbox. Sourced by the other scripts.
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
OPENFOAM_IMAGE=${OPENFOAM_IMAGE:-engineering-copilot/openfoam:1912}
PARAVIEW_IMAGE=${PARAVIEW_IMAGE:-engineering-copilot/paraview:5.11}

die() { echo "$*" >&2; exit 1; }

# Resolve a tag or ID once, so evidence records exactly what ran.
image_id() {
    docker image inspect --format '{{.Id}}' "$1" 2>/dev/null ||
        die "Image $1 not found. Run scripts/build.sh or set OPENFOAM_IMAGE / PARAVIEW_IMAGE."
}

# No network, no capabilities, read-only root, caller's user ID, read-only source.
sandbox() {
    docker run --rm --network=none --read-only --cap-drop=ALL \
        --security-opt=no-new-privileges --user "$(id -u):$(id -g)" \
        --mount "type=bind,src=$root/src,dst=/app/src,readonly" \
        --mount "type=bind,src=$root/cases,dst=/app/cases,readonly" "$@"
}

existing_dir() {
    [[ -d "$1" ]] || die "Directory not found: $1"
    (cd -- "$1" && pwd -P)
}

# A run's name for records: its directory, or the execution's ID for evidence/executions/<id>/run.
run_name() {
    if [[ "$(basename "$1")" == run ]]; then basename "$(dirname "$1")"; else basename "$1"; fi
}

# Create a uniquely named directory for one invocation.
new_dir() {
    local path
    path="$root/$1-$(date -u +%Y%m%dT%H%M%SZ)-$$"
    mkdir -p "$(dirname -- "$path")"
    mkdir "$path"
    echo "$path"
}

# Resource limits for the solver container. An execution plan records them, so changing
# this line means that plans made earlier can no longer be launched.
# shellcheck disable=SC2034
SOLVER_LIMITS=(--memory=4g --memory-swap=4g --cpus=2 --pids-limit=256)

# Everything one execution produces stays in this directory, named by its ID only.
execution_dir() {
    [[ "$1" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || die "Not an execution ID: $1"
    echo "$root/evidence/executions/$1"
}
