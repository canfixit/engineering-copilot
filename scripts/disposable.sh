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

# Remove what the executions in this run's own database left in evidence/executions. Call it while
# that database still runs. The worker makes the directory of an execution, refuses one that exists,
# and records the hash of the plan that it writes there. So only a directory with exactly that plan
# is certain to be this run's. Any other is named and left alone.
remove_executions() {
    local rows id plan dir
    rows=$(docker compose exec -T db psql -X -U postgres -d engineering_copilot -qAt -v ON_ERROR_STOP=1 -c \
        "SELECT id, coalesce(plan_sha256, '') FROM executions ORDER BY id") ||
        { echo 'The database did not say which executions are its own. None was removed.' >&2; return 1; }
    while IFS='|' read -r id plan; do
        [[ -n "$id" ]] && dir=$(execution_dir "$id") && [[ -e "$dir" || -L "$dir" ]] || continue
        if [[ -n "$plan" && ! -L "$dir" && -f "$dir/plan.json" &&
              "$(sha256sum < "$dir/plan.json" | cut -d' ' -f1)" == "$plan" ]]; then rm -rf -- "$dir" || return 1
        else echo "Left alone, because it does not hold a plan of this run: ${dir#"$root"/}" >&2; fi
    done <<< "$rows"
}
