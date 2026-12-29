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
| `scripts/worker.sh prepare`, `run`, `recover` | [Execution worker](execution.md#commands) |
| `scripts/compare-executions.sh <id> <id>` | [Compare two executions](execution.md) once both are finished |
| `scripts/demo.sh start`, `clean` | [Demonstration with a stub](execution-demo.md), in an installation of its own |
| `scripts/test-worker.sh` | The whole execution workflow, with a stub solver |
| `scripts/test-worker.sh killed` | Selected scenarios |
| `scripts/test-app.sh` | Follow this page in a temporary project |
| `scripts/lock-backend.sh` | Update the pinned dependencies |
| `scripts/web.sh build`, `up`, `dev`, `stop` | [Workbench](workbench.md#start) |
| `scripts/test-frontend.sh` | Workbench types, lint, tests and build, offline |
| `scripts/test-web.sh` | The workbench containers with a temporary API |
| `scripts/test-browser.sh` | The whole workbench, in a real browser. [Modes](workbench.md#checks-in-a-browser) |
| `scripts/test-workflow.sh` | Review & Execute, in a real browser, with a temporary API and a stub solver |
| `scripts/frontend-types.sh` | Regenerate the API types after an API change |
| `scripts/copilot.sh build`, `fake`, `stop` | [Gateway of the assistant](../gateway/README.md), with made-up answers. `provision` and `live` are [not approved](adr/0007-live-sender.md#before-live-use) |
| `scripts/test-gateway.sh` | The gateway, the sender of the [rehearsal](adr/0006-rehearsal-sender.md), the [live sender](adr/0007-live-sender.md) with its relay, and their containers, offline, with a made-up credential |
| `scripts/lock-frontend.sh` | Update the workbench's pinned dependencies |

`scripts/app.sh` is a thin layer over `docker compose`. For example, `import-baseline`
is `docker compose exec -T api python -m app.cli import-baseline`.

## Settings

`scripts/app.sh init` copies [.env.example](../.env.example) to `.env`, which Git
ignores. Change `API_PORT` if 8000 is in use, and `EC_REVIEWER` to set the name recorded
with decisions.

PostgreSQL reads the passwords only when it creates its data volume. If `.env` is lost
or changed afterwards, set the role passwords again:

```bash
docker compose exec db psql -U postgres -c '\password ec_app' -c '\password ec_owner' -c '\password ec_worker'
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
not in the backup. Those of the baseline are in the repository. Copy `evidence/executions/`
yourself, because the only copy of an execution's evidence is there.

## Upgrading from v0.2.0

```bash
scripts/app.sh stop
git fetch --tags && git checkout v0.3.0
scripts/app.sh init              # adds EC_WORKER_PASSWORD, changes nothing else
docker compose up --detach --wait db
scripts/db.sh backup             # before anything is migrated
scripts/app.sh build
scripts/app.sh up                # adds the ec_worker role, applies migration 0004
```

No existing record changes. In `scripts/db.sh fingerprint`, the line for `simulation_runs`
differs because the table has a new, empty column, `execution_id`.

## Upgrading an earlier database

A new installation does not need this, and neither does one made with v0.2.0. It applies to a
data volume created from the development branch before v0.2.0. Such a volume differs in two ways:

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
| Command-line approval | `scripts/test-approval.sh <mesh>` | The typed approval, with a stub solver |
| Workbench | `scripts/test-frontend.sh` | API types, states, missing and failing data, synthetic runs, accessibility |
| Workbench containers | `scripts/test-web.sh` | Proxy routes, hosts, origins and types, isolation, API outage |
| Review & Execute | `scripts/test-workflow.sh` | Every decision in Chromium through both proxies, lost answers, stale hashes, other websites, and that nothing starts without the typed approval |
| Execution | `scripts/test-worker.sh` | Request to outcome, refusals, Ctrl-C, killed worker, outages, recovery, with a stub solver |

`test-app.sh`, `test-web.sh` and `test-workflow.sh` give everything they make one name that is new for each run:
Compose projects, containers, volumes, networks and image tags. If anything has that name already, they stop
and remove nothing. The `dev` image tags of an installation stay as they are.

API tests use a real PostgreSQL 17 in a separate Compose project with its data in
memory. Each test gets its own database, and connects with the restricted role. None of
the tests runs the solver.

`test-worker.sh` generates nine real meshes, so it takes four to five minutes. It replaces
the solver with `tests/fixtures/stub-worker`, checks that before it starts, and removes the
executions it created.

`test-workflow.sh` generates six meshes and takes about ten minutes. It needs the browser image, about
1 GB, and the OpenFOAM image. It has the same stub, fixed by its image ID, and never types the approval. Everything
it makes has a name of its own and is removed, except its findings in `evidence/workflow-*`, which
Git ignores. [What it checks](workbench.md#acceptance-of-the-workflow)

## Changing the schema

Edit `backend/app/persistence/models.py`, then add a numbered file in
`backend/migrations/versions`. `alembic revision --autogenerate` gives a starting point,
but triggers and grants must be written by hand. New tables need grants for `ec_app` and `ec_worker`.
`test_migrations_from_an_empty_database` fails if the models and migrations disagree.

## Troubleshooting

- **`permission denied` reading files in a container.** Containers run as their own
  users, so a clone made with `umask 077` is unreadable to them. Clone with the usual
  `umask 022`.
- **`password authentication failed`.** `.env` no longer matches the volume. See
  [Settings](#settings).
- **`EC_WORKER_PASSWORD is missing`.** The settings come from v0.2.0. Run
  `scripts/app.sh init`.
- **`Interactive approval required`.** Run the worker from a terminal, without redirecting
  its input.
- **An execution stays `RUNNING` after a crash.** Wait two minutes, then run
  `scripts/worker.sh recover`.
- **`/health/ready` returns 503.** The response says which of the database, migrations
  or evidence is missing.
