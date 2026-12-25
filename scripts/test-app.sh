#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Follow the documented workflow in a separate Compose project: start, import, use,
# restart, back up and restore. Never touches the development services or their data.
# Usage: scripts/test-app.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
[[ $# == 0 ]] || die 'Usage: scripts/test-app.sh'
cd "$root"
work=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ec-check-$$" COMPOSE_ENV_FILES="$work/env" API_PORT=0
cleanup() {
    local status=$?
    [[ $status == 0 ]] || docker compose logs --tail 40 || true
    # This project, its volume and its files were all created by this run.
    docker compose down --volumes >/dev/null 2>&1 || true
    docker compose --project-name "$COMPOSE_PROJECT_NAME-new" down --volumes >/dev/null 2>&1 || true
    [[ -z "${backup:-}" ]] || rm -f -- "$backup"
    rm -rf -- "$work"
    exit "$status"
}
trap cleanup EXIT
pass() { echo "ok     $*"; }

scripts/app.sh init
scripts/app.sh build >/dev/null 2>&1
scripts/app.sh up 2>/dev/null
scripts/app.sh import-baseline | tail -n 1
again=$(scripts/app.sh import-baseline)
[[ "$again" == *' 0 records added'* ]] || die 'The second import added records'
pass 'repeated import adds nothing'
docker compose exec -T api python - < backend/tests/walkthrough.py

address=$(docker compose port api 8000)
[[ "$address" == 127.0.0.1:* ]] || die "API is published on $address"
curl --fail --silent --max-time 10 "http://$address/health/ready" >/dev/null
pass 'API reachable on localhost only'
[[ -z "$(docker compose ps --format '{{.Ports}}' db | grep -- '->' || true)" ]] || die 'PostgreSQL is published'
pass 'PostgreSQL has no published port'
if docker compose exec -T api python -c 'import socket; socket.create_connection(("1.1.1.1", 443), 3)' 2>/dev/null; then
    die 'The API container can reach the internet'
fi
pass 'API container cannot reach the internet'

before=$(scripts/db.sh fingerprint)
grep -q '^approvals|2|' <<< "$before" || die 'Unexpected approvals'
scripts/app.sh stop 2>/dev/null
scripts/app.sh up >/dev/null 2>&1
[[ "$(scripts/db.sh fingerprint)" == "$before" ]] || die 'Records changed across a restart'
pass 'every record kept after the containers were removed and recreated'

backup=$(scripts/db.sh backup | sed 's/^Backup: //')
scripts/db.sh restore "$backup" restore_check >/dev/null
[[ "$(scripts/db.sh fingerprint restore_check)" == "$before" ]] || die 'The restored database differs'
if scripts/db.sh restore "$backup" restore_check >/dev/null 2>&1; then die 'Restore overwrote a database'; fi
pass 'backup restored into a separate database, identical, and cannot overwrite one'
again=$(docker compose run --rm --no-deps -T -e EC_DB_NAME=restore_check api python -m app.cli import-baseline 2>/dev/null)
[[ "$again" == *' 0 records added'* ]] || die 'The application cannot use the restored database'
pass 'application works with the restored database'
databases() { docker compose exec -T db psql -X -U postgres -qAt -c 'SELECT datname FROM pg_database ORDER BY 1'; }
present=$(databases)
head -c 2000 "$backup" > "$work/header-only.dump"        # Unreadable from the start.
size=$(stat -c %s "$backup")
head -c $((size - 4000)) "$backup" > "$work/cut-short.dump"  # Readable list, missing data.
for damaged in header-only cut-short; do
    if scripts/db.sh restore "$work/$damaged.dump" damaged_check >/dev/null 2>&1; then die "Restored $damaged"; fi
    [[ "$(databases)" == "$present" ]] || die "A failed restore ($damaged) left a database behind"
done
pass 'damaged backups refused, nothing left behind'
if docker compose exec -T db psql -X -U postgres -d restore_check -c 'DELETE FROM approvals' >/dev/null 2>&1; then
    die 'The restored approvals can be deleted'
fi
pass 'restored records are still append-only'

COMPOSE_PROJECT_NAME+=-new docker compose up --detach --wait db >/dev/null 2>&1
COMPOSE_PROJECT_NAME+=-new scripts/db.sh restore "$backup" recovered >/dev/null
[[ "$(COMPOSE_PROJECT_NAME+=-new scripts/db.sh fingerprint recovered)" == "$before" ]] || die 'Recovery on a new server differs'
pass 'backup recovered on a new, empty PostgreSQL server, identical'
echo 'PASS: documented workflow. No solver was run.'
