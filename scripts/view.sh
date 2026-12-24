#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# ParaView views of a mesh or solved case, in a WSLg window or as a PNG.
# Usage: scripts/view.sh mesh  CASE [airfoil|leading|trailing|wake|domain] [gui|png]
#        scripts/view.sh field CASE [p|U|vectors] [gui|png]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/view.sh mesh|field CASE [view] [gui|png]. CASE is a directory such as evidence/<run>/aoa0'
[[ $# -ge 2 && $# -le 4 ]] || die "$usage"
kind=$1; input=$(existing_dir "$2"); mode=${4:-gui}
case "$mode" in gui|png) ;; *) die "$usage";; esac
[[ -f "$input/constant/polyMesh/owner" ]] || die "No mesh in $2"
field=; plot=; frame=
case "$kind" in
    mesh) frame=${3:-airfoil}; view=$frame
        case "$frame" in airfoil|leading|trailing|wake|domain) ;; *) die "$usage";; esac;;
    field) plot=${3:-p}; view=$plot; field=$plot
        case "$plot" in p|U) ;; vectors) field=U;; *) die "$usage";; esac
        [[ -f "$input/2000/$field" ]] || die "No $field at iteration 2000 in $2";;
    *) die "$usage";;
esac
image=$(image_id "$PARAVIEW_IMAGE")
args=()
if [[ "$mode" == gui ]]; then
    [[ "${DISPLAY:-:0}" =~ ^:([0-9]+)(\.[0-9]+)?$ ]] || die "Expected a local WSLg DISPLAY, found $DISPLAY"
    socket="X${BASH_REMATCH[1]}"; sockets=/mnt/wslg/.X11-unix
    [[ -S "$sockets/$socket" ]] || sockets=$(cd /tmp/.X11-unix && pwd -P)
    [[ -S "$sockets/$socket" ]] || die "Missing WSLg socket $socket"
    args=(-e "DISPLAY=${DISPLAY:-:0}" --mount "type=bind,src=$sockets,dst=/x11,readonly")
fi
out=$(new_dir "viewer-exports/$kind-$view")
echo "Exports: ${out#"$root"/}"
printf '%s\n' "$image" "$(basename "$(dirname "$input")")/$(basename "$input")" "$kind $view" > "$out/session.txt"
sandbox --init --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=512m --shm-size=256m \
    -e LP_NUM_THREADS=2 -e OMP_NUM_THREADS=2 -e VTK_SMP_MAX_THREADS=2 \
    -e "MODE=$mode" -e "FIELD=$field" -e "PLOT=$plot" -e "FRAME=$frame" "${args[@]}" \
    --mount "type=bind,src=$input,dst=/input,readonly" --mount "type=bind,src=$out,dst=/exports" \
    "$image" "${kind}_view.py" 2>&1 | tee "$out/viewer.log"
