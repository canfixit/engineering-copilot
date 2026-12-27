# Architecture

Three parts share one set of engineering rules:

- The **command-line workflow** in `src/` and `scripts/` prepares cases, asks for typed
  approval, runs the solver and assesses results.
- The **application** in `backend/` stores projects, configurations, decisions, executions
  and results in PostgreSQL. Its API cannot run a solver.
- The **workbench** in `frontend/` shows those records and asks the API to compare runs.
  M10.5 adds a controlled local workflow for proposals and execution decisions.

`scripts/worker.sh` joins them. It runs in the engineer's terminal, takes authorised
executions from the database and passes them to the command-line workflow.

```mermaid
flowchart LR
    U[Engineer] -->|localhost| API
    U -->|localhost, browser| WEB[Workbench, nginx]
    WEB -->|Reads, comparison, ADR 0002 workflow| API
    U -->|terminal, typed approval| CLI[scripts/ and src/]
    subgraph Compose
        API[FastAPI] -->|ec_app role| DB[(PostgreSQL)]
        M[migrate, one-shot] -->|ec_owner role| DB
    end
    CLI --> S[OpenFOAM container]
    S --> E[(evidence/)]
    API -. imports as a library .-> SRC[src/ engineering rules]
    API -->|read-only| B[(results/baseline<br>evidence/examples)]
    U -->|terminal, typed approval| W[scripts/worker.sh]
    W -->|one-shot steps, ec_worker role| DB
    W --> CLI
    API -->|read-only| E
```

[Execution](execution.md) describes the worker, its states, evidence and recovery.
[ADR 0001](adr/0001-controlled-solver-execution.md) records why it is built this way and
what was rejected. The [v0.3.0 verification](release-verification-v0.3.0.md) covers this path
with the real solver.

## API

| Package in `backend/app` | Responsibility |
|---|---|
| `api` | HTTP endpoints, error format, request limits, health |
| `schemas` | Request and response models |
| `services` | Transactions and use cases: workflow, executions, worker, results, import, templates |
| `domain` | States, configuration rules, execution plan, comparison rules. No database or HTTP |
| `persistence` | SQLAlchemy models and sessions |
| `adapters` | Evidence files, the v0.1.0 archive format, execution evidence |
| `core` | Settings and errors |
| `worker` | The worker's database steps, as a command. Not reachable over HTTP |

The [workflow](workflow.md), [database](database.md), [endpoints](api.md) and
[development commands](development.md) have their own pages.

### Decisions

| Decision | Reason |
|---|---|
| Import `src/` as a library | One definition of supported cases, convergence and comparison. The API adds checks and never restates limits. |
| Bind approval to rendered input hashes | The configuration contains the SHA-256 of every file the template generates, so an approval covers the exact solver input, not just the parameters. |
| Validate and submit in one step | A separate `VALIDATED` state would never be visible. |
| Put the invariants in PostgreSQL too | Append-only triggers and composite foreign keys hold for any client, including the worker. |
| Services use SQLAlchemy sessions directly | A repository layer would only wrap single queries. |
| Synchronous code | One local user and short queries. |
| Do not store comparisons | They are cheap, deterministic and depend on evidence being intact now. |
| Separate database roles | The API cannot delete records, change the schema, claim or launch. The worker cannot authorise. |

### Adding authentication

Not implemented. `get_reviewer` in `backend/app/api/dependencies.py` is the only source
of identity. Authentication would replace it with a verified principal, add a new
`identity_kind`, and check permissions per endpoint. Existing decisions stay labelled
`local_development`. TLS, rate limits and an audit of access would also be needed before
the API could leave localhost.

## Workbench

A React application, built to static files. nginx and the development server, Vite,
share one policy. They pass on reads (`GET` and `HEAD` under `/api/v1/` and at
`/health/ready`), the comparison below and the writes that
[ADR 0002](adr/0002-workbench-workflow.md) lists. [Workbench](workbench.md) describes the interface.

| Decision | Reason |
|---|---|
| A same-origin proxy with CORS disabled | The browser uses one local origin. The API [checks direct requests](api.md#who-can-write) itself. |
| Explicit raw POST targets | A new endpoint cannot become a workbench action by accident. |
| Separate `POST /api/v1/comparisons` | The API alone decides eligibility and differences. It stores nothing. |
| Check Host before any rewrite | Both proxies must preserve protection against DNS rebinding. Vite's default accepts other IP addresses and subdomains of localhost. |
| `compose.web.yaml`, separate from `compose.yaml` | Execution plans bind `compose.yaml`. A change to the interface must not end an authorisation. |
| Types generated from the API's OpenAPI description | The client cannot drift from the API unnoticed. A test compares them. |
| Each part loads and fails on its own | A missing assessment does not hide the evidence, and nothing takes its place. |
| No router, state or component library | One view with a selection in the address. React and Chart.js are the only runtime dependencies. |
| [Chart.js](https://www.chartjs.org) for charts | Maintained, MIT, has logarithmic and reversed axes, and runs under the strict content security policy. One file uses it, so it can be replaced. |

### The comparison exception

The proxies compare the request with `POST /api/v1/comparisons` as it was sent. A query, a
trailing slash, an encoded character, `..`, a doubled slash, a full URL or a different case is
refused, even where a server would resolve it to the same endpoint. The host name has to be
`localhost` or `127.0.0.1`, as for reading. A request that is refused never reaches the API.

A comparison without an `Origin`, as a program sends it, is passed on. One that names another
page, or sends an empty `Origin`, is refused.

### What the proxies check for a write

In this order, before anything is sent to the API:

| Check | Otherwise |
|---|---|
| One `Host`, `localhost` or `127.0.0.1`, with a port from 1 to 65535 or none | 421 |
| `POST` on one of the 11 listed paths, exactly as sent, with IDs in canonical form, and no method override header | 405 |
| One `Origin` with the same scheme, name and port as the page | 403 |
| `Sec-Fetch-Site`, if sent, is `same-origin` | 403 |
| One `Content-Type`, `application/json`, with no parameter but a UTF-8 charset | 415 |

The API receives the original `Host` and `Origin` of a write, so that it can repeat the check.
For reads and comparisons the proxy sends `Host: localhost`. Both proxies refuse an empty
`Origin`, `Sec-Fetch-Site` or method override header like a wrong one. nginx itself takes an empty header for a
missing one, so `frontend/nginx.js` reads these as they were sent.

`scripts/test-web.sh` checks both proxies against a recording stand-in. With a temporary API it
confirms that a comparison or a refused write changes no record. Validate and queue keep their
documented body `{}`. The proxies do not judge a payload. That is left to the API.

### M10.5 local workflow

ADR 0002 allows project and case creation, proposal drafting, validation and
configuration decisions, then a separate execution request, plan decision, queue
or cancellation. Validation supplies the revision. Standalone revision writes stay
outside the workbench. Local decisions are unauthenticated. The API owns template
choices, validation, state transitions, audit records and idempotent replay.

Every browser write needs a matching Origin and original Host including port, and JSON
even for empty actions. The published API [checks this itself](api.md#who-can-write), also
for requests that do not come through a proxy.
Direct nonbrowser clients retain the existing bodyless validate and queue calls.
The browser submits only the configuration or plan digest the engineer reviewed.
Queueing waits for a person at the worker terminal. ADR 0001 still requires typed
approval for every launch and evidence-based recovery after interruption.

## Command-line workflow

A set of Python 3.12 modules with no third-party packages, called by short shell scripts
that start restricted containers.

### Modules

| Module | Responsibility |
|---|---|
| `geometry.naca0012` | Aerofoil profile and wall vertices |
| `meshing.cgrid` | Original and revised C-grids, written as `blockMeshDict` |
| `meshing.polymesh` | Reader for ASCII OpenFOAM mesh and field files |
| `meshing.quality` | `checkMesh` parsing and location of flagged cells |
| `simulation.parameters` | Reference quantities, supported cases, flow and force axes |
| `simulation.case_files` | Fills the template in `cases/naca0012/template` |
| `simulation.prepare` | Writes both cases, meshes once, checks and hashes |
| `simulation.integrity` | Input manifests and pre-launch verification |
| `simulation.run` | Approval, solver execution and run records |
| `simulation.launch` | Solver and code identity, and the check of a case against its execution plan |
| `validation.convergence` | History extraction and acceptance criteria |
| `validation.pressure` | Independent pressure-force integration |
| `validation.moment` | Pressure moment and its sign convention |
| `validation.assess` | Assessment of a pair of runs, or a withheld comparison |
| `validation.assess_run` | Assessment of one run by the same rules |
| `validation.release` | Comparison of fresh runs with the archived baseline |
| `postprocessing.plots` | SVG figures |
| `postprocessing.mesh_view`, `field_view` | ParaView scripts |

Supported parameters are deliberately narrow: 0° or 5° at 30 m/s. Anything else is
rejected before files are written.

### Evidence

Each command writes to a new directory. Nothing is overwritten.

| Directory | Written by | Main contents |
|---|---|---|
| `evidence/mesh-*` | `generate-mesh.sh` | Both cases, `checkMesh.log`, `mesh-quality.json`, `manifest.json` |
| `evidence/aoa0-*`, `aoa5-*` | `run-case.sh` | Verified case, `approval.json`, `simpleFoam.log`, `exit.json`, fields |
| `evidence/review-*` | `assess.sh` | Histories, wall data, plots, `summary.json`, `moment.json` or `withheld.json` |
| `evidence/release-*` | `verify-release.sh` | `release.json`, `release.md` |
| `evidence/executions/<id>` | `worker.sh` | One execution: [contents](execution.md#evidence-and-provenance) |
| `viewer-exports/*` | `view.sh` | PNG, velocity samples, `session.txt` |

The container image ID is recorded each time. `manifest.json` exists only for a mesh
that passed every check, and `run-case.sh` requires it.

### Approval

1. The prepared case is copied to a new run directory.
2. Every file is compared with the SHA-256 manifest. Both cases must share the same
   mesh. Key settings are also checked directly, so a manifest that matches a wrong
   input is still refused.
3. The case is summarised on screen and the exact phrase `RUN 0` or `RUN 5` is
   required. The script refuses to run without a terminal.
4. Inputs are verified again, then the approval is saved with the manifest hash and
   the exact command.
5. Immediately before launch, the saved approval is checked against the current
   inputs, angle and command. Any difference stops the run.

After launch, `exit.json` is always written: with the exit code, with 127 if the
solver could not start, or with a null code and a reason if the run was interrupted
by a signal Python can handle. If the container itself is killed there is no record,
and a missing record is treated as a failure.

An execution from the application goes through the same steps and must also match its
authorised plan. The typed approval is the same.

This guards against mistakes and unnoticed changes. It does not authenticate the
person typing, and it is not a security boundary against someone who controls the
machine.

## Containers

The OpenFOAM and ParaView containers run as the calling user with no network, no Linux
capabilities, no privilege escalation and a read-only root filesystem. Source and inputs
are mounted read-only. Only the new output directory is writable. No container is privileged or
sees the Docker socket.

The ParaView window mounts the WSLg X11 socket. X11 clients can observe each other,
so open only trusted cases and scripts in that mode. PNG mode uses a virtual display
inside the container and needs no socket.

The API and PostgreSQL containers have the same restrictions, with these differences:

- PostgreSQL has a writable data volume and is on an internal network with no published
  port.
- The API is published on 127.0.0.1. Its network has no address translation, so it
  cannot open connections to the internet.
- Each runs as its own unprivileged user instead of the caller.
- The workbench joins the API's network and is also published on 127.0.0.1. It cannot reach
  the internet or PostgreSQL, and mounts nothing. The development server mounts the source
  read-only.
- The worker's database steps use the API image without a published port, on the database
  network only. They are started one at a time by `scripts/worker.sh`.
