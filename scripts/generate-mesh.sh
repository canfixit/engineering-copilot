#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Generate both cases and the shared mesh. Never starts the flow solver.
# Usage: scripts/generate-mesh.sh [revised|original]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
variant=${1:-revised}
case "$variant" in revised|original) ;; *) die 'Usage: scripts/generate-mesh.sh [revised|original]';; esac
image=$(image_id "$OPENFOAM_IMAGE")
out=$(new_dir evidence/mesh)
echo "Mesh evidence: ${out#"$root"/}"
echo "$image" > "$out/image.txt"
sandbox --tmpfs /tmp:rw,nosuid,nodev,size=256m --mount "type=bind,src=$out,dst=/work" "$image" \
    python -m simulation.prepare --variant "$variant" 2>&1 | tee "$out/prepare.log"
