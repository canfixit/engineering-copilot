#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run the read-only workbench next to the local API. Usage: scripts/web.sh <command>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/web.sh build|up|dev|status|logs|stop

  build   Build the workbench image. Needs the network.
  up      Serve the built workbench on http://127.0.0.1:8080. Run scripts/app.sh up first.
  dev     Serve the source with live reload on http://127.0.0.1:5173, until Ctrl-C
  status  Show the service
  logs    Follow its log
  stop    Remove its containers. The API and the database are not touched.'
cd "$root"
[[ $# == 1 ]] || die "$usage"
app=${COMPOSE_PROJECT_NAME:-engineering-copilot}
export EC_API_NETWORK="${app}_localhost"
compose() { docker compose --project-name "$app-web" -f compose.web.yaml "$@"; }
need_api() {
    docker network inspect "$EC_API_NETWORK" >/dev/null 2>&1 ||
        die "The network $EC_API_NETWORK does not exist. Run scripts/app.sh up first."
}

case "$1" in
    build) compose build web;;
    up)
        need_api
        compose up --detach --wait web
        echo "Workbench: http://$(compose port web 8080)";;
    dev)
        need_api
        compose build --quiet dev
        echo "Workbench with live reload: http://127.0.0.1:${WEB_DEV_PORT:-5173}"
        compose run --rm --service-ports dev;;
    status) compose ps;;
    logs) compose logs --follow --tail 100;;
    stop) compose --profile dev down;;
    *) die "$usage";;
esac
