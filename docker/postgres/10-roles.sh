#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Runs when PostgreSQL initialises an empty data directory, and again from
# scripts/app.sh up, so that a database from an earlier version gains new roles.
# Existing roles keep their passwords.
#   ec_owner   owns the schema and runs migrations
#   ec_app     used by the API, with only the privileges each migration grants
#   ec_worker  used by the execution worker. Cannot approve or authorise anything
set -euo pipefail
psql -X -q -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v database="$POSTGRES_DB" -v owner_password="$EC_OWNER_PASSWORD" \
    -v app_password="$EC_APP_PASSWORD" -v worker_password="$EC_WORKER_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', name, password)
FROM (VALUES ('ec_owner', :'owner_password'), ('ec_app', :'app_password'),
             ('ec_worker', :'worker_password')) AS wanted (name, password)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = name) \gexec
ALTER DATABASE :"database" OWNER TO ec_owner;
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database" TO ec_app, ec_worker;
-- An open connection to template1 would also block creating databases, such as a restore.
REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
SQL
