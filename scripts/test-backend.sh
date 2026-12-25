#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Lint and test the API against a disposable PostgreSQL. No solver, no development data.
# Usage: scripts/test-backend.sh [lint | format | pytest arguments]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
cd "$root"
compose() { docker compose -f compose.test.yaml "$@"; }
compose build --quiet tests
if [[ "${1:-}" == format ]]; then
    compose run --rm --no-deps --user "$(id -u):$(id -g)" --volume "$root/backend:/backend" \
        --workdir /backend tests sh -c 'ruff check --fix . && ruff format .'
    exit
fi
compose run --rm --no-deps tests sh -c 'ruff check . && ruff format --check .'
[[ "${1:-}" != lint ]] || exit 0
# Only this script's own throwaway project, whose data is in memory.
trap 'compose down >/dev/null 2>&1' EXIT
if [[ $# -gt 0 ]]; then
    compose run --rm tests python -m pytest "$@"
    exit
fi
# Test files are independent, and each uses its own databases, so run them together.
# shellcheck disable=SC2016
compose run --rm tests bash -c '
    for file in tests/test_*.py; do
        python -m pytest -q "$file" > "/tmp/$(basename "$file").log" 2>&1 & pids+=($!) files+=("$file")
    done
    status=0
    for i in "${!pids[@]}"; do
        wait "${pids[$i]}" || status=1
        echo "== ${files[$i]}"; cat "/tmp/$(basename "${files[$i]}").log"
    done
    [[ $status == 0 ]] && echo "PASS: ${#files[@]} test files" || echo "FAILED"
    exit $status'
