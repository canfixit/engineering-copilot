#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run the local API and PostgreSQL. Usage: scripts/app.sh <command>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/app.sh init|build|up|migrate|import-baseline|status|logs|stop

  init             Create .env with random passwords, or add missing settings to it
  build            Build the API image
  up               Start PostgreSQL, apply migrations and start the API
  migrate          Apply database migrations
  import-baseline  Import the archived v0.1.0 results. Safe to repeat. Run up first.
  status           Show the services
  logs             Follow the service logs
  stop             Stop and remove the containers. The database volume is kept.'
cd "$root"
[[ $# == 1 ]] || die "$usage"
env_file=${COMPOSE_ENV_FILES:-.env}
[[ "$1" == init || -f "$env_file" ]] || die "No $env_file file. Run scripts/app.sh init first."

# Adds roles that a database from an earlier version lacks. Changes no existing role.
ensure_roles() { docker compose exec -T db bash /docker-entrypoint-initdb.d/10-roles.sh; }

case "$1" in
    init)
        umask 077
        existing=; [[ ! -e "$env_file" ]] || existing=1
        added=()
        # A file without a final newline would join its last line to the first new one.
        [[ -z "$existing" || -z "$(tail -c 1 "$env_file")" ]] || echo >> "$env_file"
        while IFS= read -r line; do
            if [[ -n "$existing" ]]; then
                [[ "$line" =~ ^([A-Z_]+)= ]] || continue
                ! grep -q "^${BASH_REMATCH[1]}=" "$env_file" || continue
                added+=("${BASH_REMATCH[1]}")
            fi
            if [[ "$line" =~ ^[A-Z_]+PASSWORD=$ ]]; then
                line+=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
            fi
            printf '%s\n' "$line" >> "$env_file"
        done < .env.example
        if [[ -z "$existing" ]]; then echo "Created $env_file with random passwords, readable only by you."
        elif (( ${#added[@]} )); then echo "Added to $env_file: ${added[*]}. Existing settings are unchanged."
        else echo "$env_file already exists. Nothing changed."; fi;;
    build) docker compose build api;;
    up)
        mkdir -p evidence/executions  # Otherwise Docker creates it, owned by root.
        docker compose up --detach --wait db
        ensure_roles
        docker compose up --detach --wait db api
        echo "API documentation: http://$(docker compose port api 8000)/docs";;
    migrate)
        docker compose up --detach --wait db
        ensure_roles
        docker compose run --rm migrate;;
    import-baseline) docker compose exec -T api python -m app.cli import-baseline;;
    status) docker compose ps;;
    logs) docker compose logs --follow --tail 100;;
    stop) docker compose down;;
    *) die "$usage";;
esac
