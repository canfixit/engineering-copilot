#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Summarise checkMesh results and locate flagged cells. Read-only.
# Usage: scripts/diagnose-mesh.sh evidence/mesh-.../aoa0
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 1 ]] || die 'Usage: scripts/diagnose-mesh.sh evidence/mesh-.../aoa0'
case_dir=$(existing_dir "$1")
[[ -f "$case_dir/checkMesh.log" ]] || die "No checkMesh.log in $1"
image=$(image_id "$OPENFOAM_IMAGE")
sandbox --mount "type=bind,src=$case_dir,dst=/input,readonly" "$image" python -m meshing.quality /input
