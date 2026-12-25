#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Back up and restore the application database. The services must be running.
# Usage: scripts/db.sh backup
#        scripts/db.sh restore backups/<file>.dump <new database name>
#        scripts/db.sh fingerprint [database name]
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
usage='Usage: scripts/db.sh backup | restore <file> <new database> | fingerprint [database]'
command=${1:-}
[[ "$command" != restore || $# == 3 ]] || die "$usage"
if [[ "$command" == restore ]]; then
    [[ -f "$2" ]] || die "Backup not found: $2"
    file=$(cd -- "$(dirname -- "$2")" && pwd -P)/$(basename -- "$2")
fi
cd "$root"
in_db() { docker compose exec -T db "$@"; }
sql() { in_db psql -X -v ON_ERROR_STOP=1 -U postgres -qAt "$@"; }
# shellcheck disable=SC2016
current=$(in_db sh -c 'printf %s "$POSTGRES_DB"')

case "$command" in
    backup)
        umask 077
        mkdir -p backups
        out="backups/$current-$(date -u +%Y%m%dT%H%M%SZ).dump"
        [[ ! -e "$out" ]] || die "$out already exists."
        trap 'rm -f -- "$out.partial"' EXIT
        in_db pg_dump -U postgres --format=custom "$current" > "$out.partial"
        in_db pg_restore --list < "$out.partial" > /dev/null  # Readable from start to end.
        mv "$out.partial" "$out"
        echo "Backup: $out";;
    restore)
        # Only ever into a new database, so a restore cannot overwrite anything.
        [[ "$3" =~ ^[a-z][a-z0-9_]{0,62}$ ]] || die 'Use lower-case letters, digits and underscores for the name.'
        [[ -z "$(sql -c "SELECT 1 FROM pg_database WHERE datname = '$3'")" ]] || die "Database $3 already exists. Choose a new name."
        in_db pg_restore --list < "$file" > /dev/null || die 'The backup is not readable. Nothing was created.'
        sql -c "CREATE DATABASE $3 OWNER ec_owner"
        sql -c "REVOKE ALL ON DATABASE $3 FROM PUBLIC" -c "GRANT CONNECT ON DATABASE $3 TO ec_app, ec_worker"
        if ! in_db pg_restore -U postgres --exit-on-error --single-transaction --dbname "$3" < "$file"; then
            sql -c "DROP DATABASE $3"  # Created a moment ago by this command, and still empty.
            die "Restore failed. $3 was removed and $current is unchanged."
        fi
        echo "Restored into $3. $current is unchanged.";;
    fingerprint)
        # Row count and content hash of every table, to compare two databases.
        database=${2:-$current}
        sql -d "$database" <<'SQL';;
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(t::text, ''|'' ORDER BY t::text), '''')) FROM %I t', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SQL
    *) die "$usage";;
esac
