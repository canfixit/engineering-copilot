# Architecture

Two parts share one set of engineering rules:

- The **command-line workflow** in `src/` and `scripts/` prepares cases, asks for typed
  approval, runs the solver and assesses results.
- The **API** in `backend/` stores projects, configurations, decisions and archived
  results in PostgreSQL. It cannot run a solver.

```mermaid
flowchart LR
    U[Engineer] -->|localhost| API
    U -->|terminal, typed approval| CLI[scripts/ and src/]
    subgraph Compose
        API[FastAPI] -->|ec_app role| DB[(PostgreSQL)]
        M[migrate, one-shot] -->|ec_owner role| DB
    end
    CLI --> S[OpenFOAM container]
    S --> E[(evidence/)]
    API -. imports as a library .-> SRC[src/ engineering rules]
    API -->|read-only| B[(results/baseline<br>evidence/examples)]
    W[Execution worker] -. planned .-> DB
    W -. planned .-> S
```

The execution worker is planned and does not exist.

## API

| Package in `backend/app` | Responsibility |
|---|---|
| `api` | HTTP endpoints, error format, request limits, health |
| `schemas` | Request and response models |
| `services` | Transactions and use cases: workflow, results, import, templates |
| `domain` | States, configuration rules, comparison rules. No database or HTTP |
| `persistence` | SQLAlchemy models and sessions |
| `adapters` | Evidence files and the v0.1.0 archive format |
| `core` | Settings and errors |

The [workflow](workflow.md), [database](database.md), [endpoints](api.md) and
[development commands](development.md) have their own pages.

### Decisions

| Decision | Reason |
|---|---|
| Import `src/` as a library | One definition of supported cases, convergence and comparison. The API adds checks and never restates limits. |
| Bind approval to rendered input hashes | The configuration contains the SHA-256 of every file the template generates, so an approval covers the exact solver input, not just the parameters. |
| Validate and submit in one step | A separate `VALIDATED` state would never be visible. |
| Put the invariants in PostgreSQL too | Append-only triggers and composite foreign keys hold for any client, including future workers. |
| Services use SQLAlchemy sessions directly | A repository layer would only wrap single queries. |
| Synchronous code | One local user and short queries. |
| Do not store comparisons | They are cheap, deterministic and depend on evidence being intact now. |
| Refuse non-archived runs in the database | Nothing can look like a new execution before execution exists. |
| Separate database roles | The API cannot delete records or change the schema. |

### Adding an execution worker

Not implemented. The intended path is a separate process, with no solver or Docker
access in the API:

1. A new approval scope, `execution`, bound to the revision, input manifest, image and
   exact command. Configuration approval is not enough.
2. A migration that replaces the archived-only constraint with a required link to that
   authorisation, and lets a run's status change while it is live.
3. A worker that claims `QUEUED` rows with `FOR UPDATE SKIP LOCKED`, repeats the
   pre-launch verification in `simulation.integrity`, and appends to `run_events`.
4. The same rule as today for a run without an exit record: it is a failure.

### Adding authentication

Not implemented. `get_reviewer` in `backend/app/api/dependencies.py` is the only source
of identity. Authentication would replace it with a verified principal, add a new
`identity_kind`, and check permissions per endpoint. Existing decisions stay labelled
`local_development`. TLS, rate limits and an audit of access would also be needed before
the API could leave localhost.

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
| `validation.convergence` | History extraction and acceptance criteria |
| `validation.pressure` | Independent pressure-force integration |
| `validation.moment` | Pressure moment and its sign convention |
| `validation.assess` | Assessment of a pair of runs, or a withheld comparison |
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
