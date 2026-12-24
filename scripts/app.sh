#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run the local API and PostgreSQL. Usage: scripts/app.sh <command>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/app.sh init|build|up|migrate|import-baseline|status|logs|stop

  init             Create .env with random passwords. Keeps an existing file.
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

case "$1" in
    init)
        [[ ! -e "$env_file" ]] || { echo "$env_file already exists. Nothing changed."; exit 0; }
        umask 077
        while IFS= read -r line; do
            if [[ "$line" =~ ^[A-Z_]+PASSWORD=$ ]]; then
                line+=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
            fi
            printf '%s\n' "$line"
        done < .env.example > "$env_file"
        echo "Created $env_file with random passwords, readable only by you.";;
    build) docker compose build api;;
    up)
        docker compose up --detach --wait db api
        echo "API documentation: http://$(docker compose port api 8000)/docs";;
    migrate) docker compose run --rm migrate;;
    import-baseline) docker compose exec -T api python -m app.cli import-baseline;;
    status) docker compose ps;;
    logs) docker compose logs --follow --tail 100;;
    stop) docker compose down;;
    *) die "$usage";;
esac
