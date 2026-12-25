#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Generate both cases and the shared mesh. Never starts the flow solver.
# Usage: scripts/generate-mesh.sh [revised|original]
#        scripts/generate-mesh.sh --execution <id>   (used by scripts/worker.sh)
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/generate-mesh.sh [revised|original] | --execution <id>'
if [[ "${1:-}" == --execution ]]; then
    [[ $# == 2 ]] || die "$usage"
    variant=revised; out=$(execution_dir "$2")/prepared
else
    variant=${1:-revised}; out=
    case "$variant" in revised|original) ;; *) die "$usage";; esac
fi
image=$(image_id "$OPENFOAM_IMAGE")
if [[ -n "$out" ]]; then mkdir "$out"; else out=$(new_dir evidence/mesh); fi
echo "Mesh evidence: ${out#"$root"/}"
echo "$image" > "$out/image.txt"
sandbox --tmpfs /tmp:rw,nosuid,nodev,size=256m --mount "type=bind,src=$out,dst=/work" "$image" \
    python -m simulation.prepare --variant "$variant" 2>&1 | tee "$out/prepare.log"
