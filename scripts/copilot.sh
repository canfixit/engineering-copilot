#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Run the opt-in gateway of the assistant next to the workbench. Usage: scripts/copilot.sh <command>
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/copilot.sh build|fake|live|status|logs|stop

  build   Build both gateway images. Needs the network.
  fake    Serve the workbench with made-up answers. No credential, no way out.
  live    Serve it with the real provider. Needs COPILOT_LIVE=yes, and a credential in
          ~/.config/engineering-copilot/openai_api_key that only you can read. Costs money.
  status  Show the services
  logs    Follow the log of the gateway
  stop    Remove the gateway. scripts/web.sh up then takes the workbench off its network.'
cd "$root"
[[ $# == 1 ]] || die "$usage"
app=${COMPOSE_PROJECT_NAME:-engineering-copilot}
EC_API_NETWORK="${app}_localhost" COPILOT_USER="$(id -u):$(id -g)"
export EC_API_NETWORK COPILOT_USER
compose() { docker compose --project-name "$app-web" -f compose.web.yaml -f compose.copilot.yaml --profile fake --profile live "$@"; }
remove() { compose rm --stop --force copilot copilot-fake; }
up() { # up SERVICE: the workbench with this one gateway
    docker network inspect "$EC_API_NETWORK" >/dev/null 2>&1 ||
        die "The network $EC_API_NETWORK does not exist. Run scripts/app.sh up first."
    # Both have the same name on the network.
    remove >/dev/null 2>&1
    compose up --detach --wait --no-build web "$1"
    echo "Workbench: http://$(compose port web 8080)"
}

case "$1" in
    build) compose build copilot copilot-fake;;
    fake) up copilot-fake; echo 'The answers of the assistant are SYNTHETIC.';;
    live)
        [[ "${COPILOT_LIVE:-}" == yes ]] ||
            die 'Nothing was started. What is written to the assistant would go to OpenAI and cost money. See docs/adr/0005-responses-gateway.md, then set COPILOT_LIVE=yes.'
        [[ "$(id -u)" != 0 ]] || die 'Do not run this as root.'
        up copilot;;
    status) compose ps;;
    logs) compose logs --follow --tail 100 copilot copilot-fake;;
    stop) remove;;
    *) die "$usage";;
esac
