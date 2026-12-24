#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# MODE=gui uses the WSLg socket mounted at /x11. MODE=png renders off screen.
set -euo pipefail
script=/app/src/postprocessing/$1
umask 077
mkdir -p "$HOME" "$XDG_RUNTIME_DIR" /tmp/case
for entry in /input/constant /input/system /input/[0-9]*; do
    if [[ -d "$entry" && ! -L "$entry" ]]; then ln -s "$entry" /tmp/case/; fi
done
touch /tmp/case/case.foam
dpkg-query -W paraview python3-paraview
if [[ "$MODE" == gui ]]; then
    ln -s /x11 /tmp/.X11-unix
    glxinfo -B || { echo 'WSLg OpenGL check failed. Check DISPLAY in Ubuntu.' >&2; exit 1; }
    exec paraview --disable-registry --script="$script"
fi
mkdir -m 1777 /tmp/.X11-unix
export DISPLAY=:99
Xvfb "$DISPLAY" -screen 0 2000x1200x24 -nolisten tcp 2>/tmp/xvfb.log &
for _ in $(seq 50); do [[ -S /tmp/.X11-unix/X99 ]] && break; sleep 0.1; done
[[ -S /tmp/.X11-unix/X99 ]] || { cat /tmp/xvfb.log >&2; exit 1; }
pvpython "$script"
