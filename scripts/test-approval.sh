#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Exercise run-case.sh from prompt to exit record, with a stub in place of the
# solver. The real solver is not in the image used here.
# Usage: scripts/test-approval.sh evidence/mesh-...
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 1 ]] || die 'Usage: scripts/test-approval.sh evidence/mesh-...'
command -v script >/dev/null || die 'This test needs the "script" command from util-linux.'
mesh=$(existing_dir "$1")
base=$(image_id "$OPENFOAM_IMAGE")
stub=engineering-copilot/stub-solver:test
docker build -q -t "$stub" --build-arg "BASE=$OPENFOAM_IMAGE" "$root/tests/fixtures/stub-solver" >/dev/null
[[ $(docker image inspect --format '{{index .Config.Labels "engineering-copilot.stub-solver"}}' "$stub") == true ]] ||
    die 'Stub image not confirmed. Nothing was run.'
sandbox "$stub" grep -q 'STUB SOLVER' /usr/bin/simpleFoam || die 'Stub image not confirmed. Nothing was run.'
[[ $(image_id "$stub") != "$base" ]] || die 'Stub image not confirmed. Nothing was run.'

work=$(mktemp -d)
created=()
cleanup() { rm -rf "$work"; if (( ${#created[@]} )); then rm -rf "${created[@]}"; fi; }
trap cleanup EXIT

# attempt NAME MESH ANGLE ANSWER: run once in a pseudo-terminal, set $code, $log and $dir.
attempt() {
    log="$work/$1.log"; code=0
    { sleep 2; printf '%s\n' "$4"; sleep 2; } |
        OPENFOAM_IMAGE=$stub script -qec "'$root/scripts/run-case.sh' '$2' $3" /dev/null >"$log" 2>&1 || code=$?
    dir="$root/$(sed -n 's/^Run evidence: \([^[:space:]]*\).*/\1/p' "$log" | head -1)"
    [[ "$dir" == "$root"/evidence/aoa"$3"-* && -d "$dir" ]] || { cat "$log"; die "$1: no run directory"; }
    created+=("$dir")
}
expect() { # expect NAME CONDITION...
    local name=$1; shift
    if "$@"; then echo "ok    $name"; else cat "$log"; die "FAILED $name"; fi
}
not_launched() { [[ ! -e "$dir/approval.json" && ! -e "$dir/simpleFoam.log" && ! -e "$dir/exit.json" ]]; }

attempt wrong-phrase "$mesh" 5 'RUN 0'
expect 'wrong phrase refused' test "$code" -ne 0
expect 'wrong phrase launches nothing' not_launched

attempt success "$mesh" 5 'RUN 5'
expect 'approved run exits cleanly' test "$code" -eq 0
expect 'stub ran, not the solver' grep -q 'STUB SOLVER' "$dir/simpleFoam.log"
expect 'success recorded' grep -q '"returncode": 0' "$dir/exit.json"
expect 'approval bound to the manifest' grep -q "$(sha256sum "$dir/manifest.json" | cut -d' ' -f1)" "$dir/approval.json"

attempt failure "$mesh" 0 'RUN 0'
expect 'solver failure reported' test "$code" -ne 0
expect 'failure recorded' grep -q '"returncode": 1' "$dir/exit.json"

cp -r "$mesh" "$work/tampered"
echo '// edited' >> "$work/tampered/aoa5/system/fvSolution"
attempt tampered "$work/tampered" 5 'RUN 5'
expect 'changed input refused' grep -q 'Input hash or file list changed' "$log"
expect 'changed input launches nothing' not_launched

if "$root/scripts/run-case.sh" "$mesh" 5 </dev/null >"$work/tty.log" 2>&1; then die 'FAILED ran without a terminal'; fi
expect 'no terminal refused' grep -q 'Interactive approval required' "$work/tty.log"
echo 'PASS: approval paths behave as documented. The real solver was not used.'
