#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Redraw the residual, force, Cp and y+ figures from the published CSV files
# and compare them with the published figures. Needs no raw solver output.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
image=$(image_id "$OPENFOAM_IMAGE")
out=$(new_dir evidence/plots)
sandbox --mount "type=bind,src=$root/results/baseline/data,dst=/data,readonly" \
    --mount "type=bind,src=$out,dst=/work" "$image" python -m postprocessing.plots /data
for name in convergence surface; do
    cmp "$out/$name.svg" "$root/results/baseline/figures/$name.svg" || die "$name.svg differs from the published figure"
    echo "$name.svg matches the published figure"
done
