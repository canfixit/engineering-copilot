# SPDX-License-Identifier: Apache-2.0
# shellcheck shell=bash
# One name for everything that a test makes and removes again: its Compose projects, containers,
# volumes, networks and image tags. Sourced after common.sh, which execution plans bind.

# Set once nothing has the name. A cleanup must not remove anything before that, because until
# then it could belong to somebody else.
# shellcheck disable=SC2034
claimed=

unique() { echo "$1-$$-$(od -An -N4 -tx4 /dev/urandom | tr -d ' \n')"; }

# claim NAME: make sure that no name, Compose project or image tag begins with it.
claim() {
    local kind found options label='{{.Label "com.docker.compose.project"}}'
    for kind in container volume network image; do
        case $kind in
            container) options=(--all --format "{{.Names}} $label");;
            image) options=(--format '{{.Tag}}');;
            *) options=(--format "{{.Name}} $label");;
        esac
        found=$(docker "$kind" ls "${options[@]}") || die 'Docker did not list what exists. Nothing was made.'
        ! awk -v name="$1" 'index($1, name) == 1 || index($2, name) == 1 { found = 1 } END { exit !found }' <<< "$found" ||
            die "A $kind with the name $1 already exists. It was left alone, and nothing was made."
    done
    claimed=$1
}
