#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Verify one prepared case and run simpleFoam after typed approval.
# Usage: scripts/run-case.sh evidence/mesh-... 0|5
#        scripts/run-case.sh --execution <id> 0|5   (used by scripts/worker.sh)
# With --execution, the case must also match the plan authorised in the application.
# Both forms ask for the same typed approval.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/run-case.sh evidence/mesh-... 0|5'
command=(python -m simulation.run); options=()
if [[ "${1:-}" == --execution ]]; then
    [[ $# == 3 && "$3" =~ ^[05]$ ]] || die "$usage"
    execution=$(execution_dir "$2"); angle=$3
    mesh=$(existing_dir "$execution/prepared"); out=$execution/run
    [[ -f "$execution/plan.json" && ! -L "$execution/plan.json" ]] || die 'No execution plan.'
    # The name stops a second container for the same execution, and lets the worker find it.
    options=(--name "ec-solver-$2" --mount "type=bind,src=$execution/plan.json,dst=/plan.json,readonly")
    command+=("$angle" --plan /plan.json)
else
    [[ $# == 2 && "$2" =~ ^[05]$ ]] || die "$usage"
    mesh=$(existing_dir "$1"); angle=$2; out=
    command+=("$angle")
fi
[[ -f "$mesh/manifest.json" ]] || die "No manifest.json in $1. Only meshes that pass checkMesh have one."
[[ -t 0 ]] || die 'Interactive approval required. Run this from a terminal.'
image=$(image_id "$OPENFOAM_IMAGE")
# An execution has one run directory, ever. mkdir fails if it was already launched.
if [[ -n "$out" ]]; then mkdir "$out"; else out=$(new_dir "evidence/aoa$angle"); fi
echo "Run evidence: ${out#"$root"/}"
echo "$image" > "$out/image.txt"
basename "$mesh" > "$out/source.txt"
{
    echo "commit $(git -C "$root" rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "modified files $(git -C "$root" status --porcelain 2>/dev/null | wc -l)"
    echo "architecture $(uname -m)"
    echo "docker engine $(docker version --format '{{.Server.Version}}')"
    echo "limits ${SOLVER_LIMITS[*]}"
} > "$out/environment.txt"
sandbox -i "${SOLVER_LIMITS[@]}" "${options[@]}" --tmpfs /tmp:rw,nosuid,nodev,size=256m --workdir /work \
    --mount "type=bind,src=$out,dst=/work" --mount "type=bind,src=$mesh,dst=/source,readonly" \
    "$image" "${command[@]}" 2>&1 | tee "$out/console.log"
