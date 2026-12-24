#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Build the images. Usage: scripts/build.sh [openfoam|paraview|all]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
target=${1:-all}
case "$target" in openfoam|paraview|all) ;; *) die 'Usage: scripts/build.sh [openfoam|paraview|all]';; esac
if [[ "$target" != paraview ]]; then docker build -t "$OPENFOAM_IMAGE" "$root/docker/openfoam"; image_id "$OPENFOAM_IMAGE"; fi
if [[ "$target" != openfoam ]]; then docker build -t "$PARAVIEW_IMAGE" "$root/docker/paraview"; image_id "$PARAVIEW_IMAGE"; fi
