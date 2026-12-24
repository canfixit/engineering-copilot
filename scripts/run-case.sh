#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Verify one prepared case and run simpleFoam after typed approval.
# Usage: scripts/run-case.sh evidence/mesh-... 0|5
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 2 && "$2" =~ ^[05]$ ]] || die 'Usage: scripts/run-case.sh evidence/mesh-... 0|5'
mesh=$(existing_dir "$1")
[[ -f "$mesh/manifest.json" ]] || die "No manifest.json in $1. Only meshes that pass checkMesh have one."
[[ -t 0 ]] || die 'Interactive approval required. Run this from a terminal.'
image=$(image_id "$OPENFOAM_IMAGE")
out=$(new_dir "evidence/aoa$2")
echo "Run evidence: ${out#"$root"/}"
echo "$image" > "$out/image.txt"
basename "$mesh" > "$out/source.txt"
{
    echo "commit $(git -C "$root" rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "modified files $(git -C "$root" status --porcelain 2>/dev/null | wc -l)"
    echo "architecture $(uname -m)"
    echo "docker engine $(docker version --format '{{.Server.Version}}')"
} > "$out/environment.txt"
sandbox -i --tmpfs /tmp:rw,nosuid,nodev,size=256m --workdir /work \
    --mount "type=bind,src=$out,dst=/work" --mount "type=bind,src=$mesh,dst=/source,readonly" \
    "$image" python -m simulation.run "$2" 2>&1 | tee "$out/console.log"
