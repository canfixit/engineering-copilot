#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Show two executions and compare their runs once both are COMPLETED. It only reads: it
# never starts, stops or changes an execution. The API decides whether to compare.
#
# Usage: scripts/compare-executions.sh [--wait [--timeout SECONDS]] <reference execution> <other execution>
#   --wait      look again every 5 seconds until both are COMPLETED or one ends otherwise
#   --timeout   stop waiting after this many seconds, 3600 by default
# Exit status: 0 compared, 1 error, 3 unfinished or timed out, 4 an execution failed, was
# cancelled or rejected, 5 comparison withheld, 130 Ctrl-C.
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/compare-executions.sh [--wait [--timeout SECONDS]] <reference execution> <other execution>'
interval=5; wait=''; timeout=''; ids=()
while (( $# )); do
    case "$1" in
        --wait) wait=yes;;
        --timeout)
            [[ "${2:-}" =~ ^[1-9][0-9]{0,5}$ ]] || die '--timeout needs a whole number of seconds, from 1 to 999999.'
            timeout=$2; shift;;
        -*) die "$usage";;
        *) ids+=("$1");;
    esac
    shift
done
[[ ${#ids[@]} == 2 && -n "${ids[0]}" && -n "${ids[1]}" ]] || die "Two execution IDs are needed. $usage"
[[ -z "$timeout" || -n "$wait" ]] || die '--timeout needs --wait.'
timeout=${timeout:-3600}
for id in "${ids[@]}"; do execution_dir "$id" >/dev/null; done
[[ "${ids[0]}" != "${ids[1]}" ]] || die 'Choose two different executions.'
cd "$root"

# The loop runs here and each look is one short command in the container, so that Ctrl-C
# leaves nothing behind. The solver belongs to another terminal and does not notice.
trap 'echo "Stopped monitoring. The executions are not affected." >&2; exit 130' INT
SECONDS=0; shown=''
while :; do
    code=0
    seen=$(docker compose exec -T api python - "${ids[@]}" < scripts/compare_executions.py) || code=$?
    if [[ -n "$seen" && "$seen" != "$shown" ]]; then echo "$seen"; shown=$seen; fi
    case "$code" in
        0|4|5) exit "$code";;
        3) ;;
        *) echo 'No comparison was made. The executions are not affected.' >&2; exit 1;;
    esac
    if [[ -z "$wait" ]]; then
        echo 'Run this again later, or add --wait.'
        exit 3
    fi
    left=$((timeout - SECONDS))
    if (( left <= 0 )); then
        echo "Not finished after $timeout seconds. Stopped waiting. The executions are not affected." >&2
        exit 3
    fi
    [[ -n "${waiting:-}" ]] || echo "Waiting up to $timeout seconds. Ctrl-C stops only this monitoring."
    waiting=yes
    sleep $(( left < interval ? left : interval ))
done
