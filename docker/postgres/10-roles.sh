#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Runs once, when PostgreSQL initialises an empty data directory.
#   ec_owner  owns the schema and runs migrations
#   ec_app    used by the API, with only the privileges each migration grants
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v database="$POSTGRES_DB" -v owner_password="$EC_OWNER_PASSWORD" -v app_password="$EC_APP_PASSWORD" <<'SQL'
CREATE ROLE ec_owner LOGIN PASSWORD :'owner_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE ec_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE :"database" OWNER TO ec_owner;
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database" TO ec_app;
-- An open connection to template1 would also block creating databases, such as a restore.
REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
SQL
