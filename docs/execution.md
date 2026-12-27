# Execution

How an approved configuration becomes one recorded solver run. The reasons for this design
are in [ADR 0001](adr/0001-controlled-solver-execution.md).

To try it without a solver, follow the [demonstration](execution-demo.md). To run the real
one, follow the [acceptance procedure](solver-acceptance.md). It was
[passed](release-verification-v0.3.0.md) on 26 December 2026.

## Architecture

```mermaid
flowchart LR
    E[Engineer] -->|HTTP on localhost| API[FastAPI]
    E -->|terminal, typed approval| W[scripts/worker.sh<br>on the host]
    subgraph Internal database network
        API -->|ec_app| DB[(PostgreSQL)]
        S[app.worker<br>one step per container] -->|ec_worker| DB
    end
    W -->|starts| S
    W -->|starts| L[scripts/run-case.sh]
    L -->|starts| O[OpenFOAM container<br>offline]
    O -->|writes| EV[(evidence/executions/ID)]
    S -->|reads| EV
    API -->|reads| EV
```

| Part | May | Cannot |
|---|---|---|
| API | Request, authorise, reject, queue, cancel, show | Start anything, reach Docker, claim or launch |
| Worker step | Claim, check, record outcomes | Reach Docker, write files, authorise |
| `scripts/worker.sh` | Start the containers named in the scripts | Launch without the typed approval |
| OpenFOAM container | Write to one new directory | Reach a network, the database or other evidence |

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PREPARING: API, request
    PREPARING --> AWAITING_EXECUTION_APPROVAL: worker, mesh and plan ready
    AWAITING_EXECUTION_APPROVAL --> AUTHORISED: API, authorise
    AWAITING_EXECUTION_APPROVAL --> REJECTED: API, reject
    AUTHORISED --> QUEUED: API, queue
    QUEUED --> CLAIMED: worker
    CLAIMED --> LAUNCHING: worker, every check passed
    LAUNCHING --> RUNNING: phrase typed
    LAUNCHING --> CANCELLED: phrase not typed
    RUNNING --> COMPLETED: exit code 0 and evidence matches
    RUNNING --> FAILED: anything else
    COMPLETED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
    REJECTED --> [*]
```

The diagram leaves out two kinds of change. The API can cancel at any time until a worker
claims the execution. The worker can record `FAILED` from any state it holds, and from
`QUEUED` if the authorisation turns out to be invalid.

- `COMPLETED` means that the solver finished and its evidence matches the plan. It says
  nothing about convergence, which is [assessed separately](#evidence-and-provenance).
- `FAILED` and `CANCELLED` always have a reason, in `status_detail`.
- Each proposal has at most one unfinished execution. When a newer configuration is
  approved, unclaimed executions of the old one are cancelled.
- Every change is in `GET /executions/{id}/events`, written by a database trigger.

## Approvals

Three separate human decisions come before a solver starts. None implies the next, and each can be
refused without undoing the one before.

| | 1. Configuration approval | 2. Execution authorisation | 3. Typed approval |
|---|---|---|---|
| The question | Is this what should be simulated? | May this one attempt run, prepared exactly like this? | Start the solver now? |
| Where | [Workbench](workbench.md#review--execute) or API | Workbench or API | Only the terminal, in `run-case.sh` |
| What you review | Parameters, units, reference values, assumptions, warnings, differences | Solver, image, mesh, inputs, commands, limits, code | The case summary that the launcher prints |
| Bound to | `configuration_sha256` | `plan_sha256` | The input manifest and the plan |
| Covers | Every later attempt with this configuration | One attempt | One launch |
| Ends when | Another configuration of the case is approved | [Anything it binds changes](#what-ends-an-authorisation), or the attempt ends | The solver ends |
| It does not | Permit a run | Start or queue anything, or answer the third | Say anything about convergence or accuracy |
| If refused | The proposal is closed | The attempt is `REJECTED`. Request another one. | The attempt is `CANCELLED`. Request another one. |

They are separate because they are answered at different times, from different facts. The first
is about engineering and needs no files. The mesh and the hashes exist only after preparation, so the second
cannot be part of the first. Hours can pass before a worker runs, so the third asks someone who is there.

Requesting, preparing and queueing are not decisions. They ask for work or offer it, and permit nothing.

```mermaid
sequenceDiagram
    actor E as Engineer
    participant A as API
    participant W as worker.sh
    participant D as Worker step and database
    participant L as run-case.sh
    E->>A: request an execution
    E->>W: prepare, from a terminal
    W->>D: claim the preparation
    W->>W: generate and check the mesh, offline
    W->>D: write the plan
    E->>A: read the plan
    E->>A: authorise with plan_sha256, then queue
    E->>W: run, from a terminal
    W->>D: claim, then check everything again
    W->>L: start the launcher
    L->>L: compare the case, command and code with the plan
    L->>E: show the case and ask for RUN 0 or RUN 5
    E->>L: type the phrase
    L->>L: verify the inputs again, start the solver
    W->>W: assess, offline
    W->>D: record the outcome and evidence
```

### The plan

`plan.json` lists everything that the authorisation covers:

- the project, case, configuration revision and configuration approval
- the hash of every input and mesh file, and the mesh quality
- the solver package and binary, the image ID, the exact commands and resource limits
- one hash over the code that prepares, launches and records the run
- the Git commit, number of modified files and application image, as a record only
- whether the result will be `executed` or `synthetic`

Its SHA-256 is the plan's identity. A plan cannot change.

### What ends an authorisation

The worker compares the following just before the launcher starts. The OpenFOAM container
compares the code, manifest, commands and authorisation again before it shows the prompt. It
verifies the case files once more after the phrase is typed.

| Changed after authorisation | Launch is refused |
|---|---|
| Any input or mesh file, `manifest.json` or `plan.json` | yes |
| The configuration was superseded | yes, until the launcher starts |
| OpenFOAM image, solver binary, commands or resource limits | yes |
| Anything in `src/`, `cases/` or `backend/app/` | yes |
| `compose.yaml`, or `common.sh`, `generate-mesh.sh`, `run-case.sh`, `worker.sh` in `scripts/` | yes |
| Any other file, such as documentation, tests or other scripts | no |
| A new commit, or the number of modified files, with the same content in the files above | no |
| The application or PostgreSQL image, installed Python packages, database schema, Docker itself | **no** |
| Time. An authorisation does not expire. | no |

Code is compared by content and not by commit, so committing a documentation change does not
cancel an execution, and an uncommitted change to a script does. The plan shows the commit
and `modified_files`, so that a reviewer can refuse a plan made from an unclean checkout.

This detects changes and mistakes. The code that compares is itself on this computer, so
someone who can edit the files or control Docker can also remove the comparison.

If a newer configuration is approved while the prompt is already waiting, the authorised run
can still be started. It is recorded under its own configuration.

The reviewer name comes from `EC_REVIEWER`. It is a label and not a verified identity.
The typed phrase is the only step that needs a terminal.

`run-case.sh --execution` cannot replace the worker. It needs `authorisation.json`, which the
worker writes after its last checks, and the container verifies that the file approves this
execution and this plan.

### In the workbench

[Review & Execute](workbench.md#attempts) covers the first two decisions, and requesting, queueing and
cancelling. It shows the commands below with the ID of the attempt, as text. It cannot run them, and the
third decision is not in it: no page or API request can give, prepare or replace the typed phrase.

## Commands

```bash
scripts/worker.sh prepare [id]   # mesh one requested execution and write its plan
scripts/worker.sh run [id]       # launch one queued execution, from a terminal
scripts/worker.sh recover        # record how interrupted executions ended
```

Without an ID they take the oldest one waiting. Each handles one execution and then ends.
Two workers cannot claim the same one.

While it holds an execution, the worker updates a heartbeat every 10 seconds. A claim whose
heartbeat is more than 120 seconds old can be taken over by `recover`, and then the old
worker can no longer change anything.

To stop a running solver, press Ctrl-C at the worker's terminal. That is recorded as an
interrupted run. The API cannot stop one.

## Evidence and provenance

Each execution has one directory, which is never reused:

| `evidence/executions/<id>/` | Contents |
|---|---|
| `prepared/` | Both cases, mesh, `checkMesh.log`, `manifest.json`, `solver.json` |
| `plan.json` | The exact bytes that were hashed and authorised |
| `authorisation.json` | The decision, as it was before launch |
| `run/` | Verified case, `approval.json`, `simpleFoam.log`, `console.log`, `exit.json`, `environment.txt`, `image.txt`, fields |
| `assessment/` | `assessment.json`, iteration and wall data, figures |
| `provenance.json` | The outcome, what was not recorded, and the origin and hash of every file |

Files that recovery adds have the suffix `-recovery-<time>`. If it finds that nothing was
launched, it leaves `run/closed.txt`, which keeps a late launcher from starting a solver.

When the solver has ended, one transaction records the run, its events, the assessment and
the SHA-256 of every file. Downloads and comparisons check those hashes again.

The assessment applies the same [criteria](../README.md#acceptance-criteria) as the command
line. The API stores the values only after recalculating them from the exported data. If
that fails in any way, the run is `not_assessable`.

| `origin` | Meaning | Can be compared |
|---|---|---|
| `archived` | Imported from the v0.1.0 baseline | yes |
| `executed` | Run here. The solver file matched its OpenFOAM package. | yes |
| `synthetic` | Run here with anything else, such as the test stub | never |

A [comparison](workflow.md#comparison) needs two eligible runs that both completed and
converged, with intact evidence. A converged run is still `not_validated` physically.

```bash
scripts/compare-executions.sh [--wait [--timeout SECONDS]] <reference id> <other id>
```

This shows the status of both executions and requests the comparison only once both are
`COMPLETED` with a recorded run. Without `--wait` it returns at once. With it, it looks every
5 seconds until both are done, one ends in any other way, or the time is up, by default after
an hour. It stops at the first API error. The API still decides whether to compare. The
command only reads, so stopping it with Ctrl-C does not touch the solver.

## Failure and recovery

| What happens | Result |
|---|---|
| Meshing or `checkMesh` fails | `FAILED`, `preparation_failed` |
| An input, plan, image, command or code changed after authorisation | `FAILED`, `revalidation_failed`. The launcher does not start. |
| The configuration was superseded | `CANCELLED`, or `FAILED` if a worker had just claimed it |
| The phrase is not typed | `CANCELLED`, `typed_approval_not_given` |
| The launcher finds a difference | `FAILED`, `refused_before_launch` |
| The solver returns an error | `FAILED`, `solver_failed` |
| Ctrl-C | `FAILED`, `interrupted` |
| Exit code 0, but the evidence does not match the plan | `FAILED`, `evidence_mismatch` |
| The container or computer stops, so there is no exit record | `FAILED`, `missing_exit_record`, after `recover` |
| The worker is killed before the launcher starts | `FAILED`, `worker_lost`, after `recover` |
| The database is unavailable at the end | The evidence stays. Run `recover` when the database is back. |
| Docker does not answer | Nothing is recorded, because the solver may still be running. Run `recover` later. |
| The disk is full while the solver writes | `FAILED`, `interrupted` or `missing_exit_record` |
| The assessment or a figure fails | The run is kept as `COMPLETED` but `not_assessable`. A missing figure alone changes nothing. |
| The computer sleeps | A worker whose claim was not taken over continues. If `recover` closed its execution, it can no longer launch or record anything. |

After a crash, wait two minutes and run `scripts/worker.sh recover`. It leaves an execution
alone while its solver container is still running. Otherwise it reads the evidence, records
the outcome and stops. If the solver had in fact finished, its result is kept.

**Nothing is ever launched again automatically.** To retry, request a new execution, which
needs a new plan, authorisation and typed approval. The failed attempt stays on record.

## Security boundaries

| Boundary | Kept by |
|---|---|
| The API cannot start a program | No Docker client, socket or solver in its image. Its database role cannot claim or launch. |
| Clients cannot supply commands, paths or solver input | Requests accept only IDs, hashes, supported parameters and comments |
| The worker cannot authorise its own work | PostgreSQL refuses `ec_worker` any insert into the authorisations |
| Neither role can rewrite history | Append-only triggers. Execution events are written by the database. |
| The solver is isolated | No network, no capabilities, no privilege escalation, read-only root and inputs, not root, limited memory, CPU and processes |
| Evidence stays in its directory | Paths are built from a checked ID. Links and unusual names are refused. |

What this does not protect against:

- Someone who controls the computer or its Docker Engine can bypass all of it.
- Any local program can call the API, including the authorise endpoint. It cannot type the
  approval through the API.
- The checks detect changes to files. They do not prevent them.
