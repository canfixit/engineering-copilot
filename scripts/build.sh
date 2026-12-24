#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Build the images. Usage: scripts/build.sh [openfoam|paraview|all] [--no-cache]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
target=${1:-all}
usage='Usage: scripts/build.sh [openfoam|paraview|all] [--no-cache]'
case "$target" in openfoam|paraview|all) ;; *) die "$usage";; esac
options=()
case "${2:-}" in '') ;; --no-cache) options=(--no-cache);; *) die "$usage";; esac
if [[ "$target" != paraview ]]; then docker build "${options[@]}" -t "$OPENFOAM_IMAGE" "$root/docker/openfoam"; image_id "$OPENFOAM_IMAGE"; fi
if [[ "$target" != openfoam ]]; then docker build "${options[@]}" -t "$PARAVIEW_IMAGE" "$root/docker/paraview"; image_id "$PARAVIEW_IMAGE"; fi
