# Development

You need Linux or WSL 2 with Docker Engine 25 or later and Compose 2.24 or later.
Nothing is installed on the host. The solver workflow has its own
[requirements and commands](reproducibility.md).

## Start

```bash
scripts/app.sh init              # create .env with random passwords
scripts/app.sh build             # build the API image, needs the network
scripts/app.sh up                # start PostgreSQL, migrate, start the API
scripts/app.sh import-baseline   # import the archived v0.1.0 results
```

Then open <http://127.0.0.1:8000/docs>, or follow the [API example](api.md#example).

| Command | Purpose |
|---|---|
| `scripts/app.sh migrate` | Apply migrations. `up` also does this. |
| `scripts/app.sh status`, `logs` | Show services, follow logs |
| `scripts/app.sh stop` | Remove the containers and keep the data |
| `scripts/db.sh backup` | Write `backups/<database>-<time>.dump` |
| `scripts/db.sh restore <file> <new name>` | Restore into a new database |
| `scripts/db.sh fingerprint [database]` | Row count and content hash of every table |
| `scripts/test-backend.sh` | Lint and all API tests |
| `scripts/test-backend.sh tests/test_http.py -k health` | Selected tests |
| `scripts/test-backend.sh lint`, `format` | Lint only, or fix and format |
| `scripts/test-app.sh` | Follow this page in a temporary project |
| `scripts/lock-backend.sh` | Update the pinned dependencies |

`scripts/app.sh` is a thin layer over `docker compose`. For example, `import-baseline`
is `docker compose exec -T api python -m app.cli import-baseline`.

## Settings

`scripts/app.sh init` copies [.env.example](../.env.example) to `.env`, which Git
ignores. Change `API_PORT` if 8000 is in use, and `EC_REVIEWER` to set the name recorded
with decisions.

PostgreSQL reads the passwords only when it creates its data volume. If `.env` is lost
or changed afterwards, set the role passwords again:

```bash
docker compose exec db psql -U postgres -c '\password ec_app' -c '\password ec_owner'
```

## Backup and restore

Data lives in the Docker volume `engineering-copilot_db-data`, which survives `stop`,
rebuilds and restarts. A backup is still needed to move or recover it.

```bash
scripts/db.sh backup
scripts/db.sh restore backups/<file>.dump restore_check
diff <(scripts/db.sh fingerprint) <(scripts/db.sh fingerprint restore_check) && echo identical
```

A restore always creates a new database and refuses an existing name. If the backup is
damaged, the new database is removed again. To use the
restored one, set `POSTGRES_DB=restore_check` in `.env` and run `scripts/app.sh up`.
On another computer, run `init` and `up` first, because a backup does not contain the
roles.

Backups contain every record in readable form. Git ignores `backups/`. Evidence files are
not in the backup. The current ones are all in the repository.

## Upgrading an earlier database

A new installation does not need this. It applies to a data volume created from the
development branch before v0.2.0. Such a volume differs in two ways:

- It may lack migration `0003`, which makes PostgreSQL check that an approval and its
  proposal agree. `scripts/app.sh up` applies it.
- `ec_app` may still connect to the `postgres` and `template1` databases. The role script
  runs only when a volume is created, so this needs one command by hand.

Neither step changes or removes an engineering record.

1. With the old version still running, make a backup and note the content of every table:

   ```bash
   scripts/db.sh backup
   scripts/db.sh fingerprint > backups/before-upgrade.txt
   ```

2. Switch to the release, rebuild and start. This applies the migration:

   ```bash
   git fetch --tags && git checkout v0.2.0
   scripts/app.sh build
   scripts/app.sh up
   ```

3. Remove the extra access. Repeating the command is harmless:

   ```bash
   docker compose exec -T db psql -U postgres \
     -c 'REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC'
   ```

4. Check the records. Only the `alembic_version` line may differ:

   ```bash
   diff backups/before-upgrade.txt <(scripts/db.sh fingerprint)
   ```

5. Check the access. `ec_app` must have `t` for the application database, and any you restored,
   but not for `postgres` or `template1`:

   ```bash
   docker compose exec -T db psql -U postgres \
     -c "SELECT datname, has_database_privilege('ec_app', datname, 'CONNECT')
         FROM pg_database WHERE datallowconn"
   ```

6. Migration `0003` checks new decisions, not existing ones. The API always wrote matching
   ones, so this should list nothing. Investigate any row before relying on that approval.
   Use your own database name if you changed `POSTGRES_DB`:

   ```bash
   docker compose exec -T db psql -U postgres -d engineering_copilot \
     -c "SELECT a.id, a.decision, p.status FROM approvals a JOIN proposals p ON p.id = a.proposal_id
         WHERE p.status <> upper(a.decision) AND NOT
               (a.decision = 'approved' AND p.status = 'SUPERSEDED' AND a.created_at <= p.updated_at)"
   ```

If something goes wrong, stop. Do not delete the volume. The backup restores into a new
database, as described above.

## Tests

| Layer | Command | Covers |
|---|---|---|
| Engineering | `scripts/test.sh` | The command-line workflow in `src/` |
| API | `scripts/test-backend.sh` | Domain rules, migrations, workflow, concurrency, import, HTTP |
| Whole application | `scripts/test-app.sh` | Real containers, restart, backup, restore, network isolation |

API tests use a real PostgreSQL 17 in a separate Compose project with its data in
memory. Each test gets its own database, and connects with the restricted role. None of
the tests runs the solver.

## Changing the schema

Edit `backend/app/persistence/models.py`, then add a numbered file in
`backend/migrations/versions`. `alembic revision --autogenerate` gives a starting point,
but triggers and grants must be written by hand. New tables need a grant for `ec_app`.
`test_migrations_from_an_empty_database` fails if the models and migrations disagree.

## Troubleshooting

- **`permission denied` reading files in a container.** Containers run as their own
  users, so a clone made with `umask 077` is unreadable to them. Clone with the usual
  `umask 022`.
- **`password authentication failed`.** `.env` no longer matches the volume. See
  [Settings](#settings).
- **`/health/ready` returns 503.** The response says which of the database, migrations
  or evidence is missing.
