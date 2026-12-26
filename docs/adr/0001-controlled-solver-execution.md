# ADR 0001: Controlled solver execution

Status: accepted, 26 December 2026, for v0.3.0. How it works is described in
[Execution](../execution.md).

## Context

v0.2.0 had two halves that did not meet. The API reviewed configurations but could not
run anything. The command line ran the solver after a typed approval, but its results
could not be recorded in the application.

Joining them must not weaken either side:

- Containers never get the Docker socket, and the API never starts a program.
- A person types the approval at a terminal for every solver run.
- The database can record what happened, including failures, without inventing any of it.

Starting a container needs access to Docker, and that access amounts to control of the
computer. So the question is which component holds it.

## Decision

1. **The coordinator is a script on the host, `scripts/worker.sh`.** The engineer runs it
   from their own terminal, with the Docker access they already have. No service gains any.
2. **Its database steps run in one-shot containers** (`python -m app.worker <step>`), which
   reach PostgreSQL as `ec_worker` and nothing else. They have no Docker access, and mount
   the evidence read-only. The script passes only checked IDs, hashes and an angle.
3. **The existing launcher stays the only way to start the solver.** `scripts/run-case.sh`
   gains an `--execution` form that adds conditions: the plan must be authorised, and the
   case, command and code must match it. The typed phrase remains, in the same code as before.
4. **An execution is one attempt**, with its own plan, authorisation and directory. A retry
   is a new execution.
5. **PostgreSQL enforces the state machine by login role.** The API can request, decide,
   queue and cancel. Only the worker can claim, launch and record an outcome.
6. **The evidence on disk decides the outcome.** Without a complete exit record that matches
   the plan, the execution has failed.
7. **A result counts as real only if the solver is proven to be the packaged one.** Anything
   else is `synthetic` and never compared.

## Alternatives rejected

| Alternative | Why not |
|---|---|
| API or worker service with the Docker socket | The socket gives control of the host. One defect in an HTTP service would be enough. |
| Docker socket proxy, or Docker in Docker | Smaller versions of the same problem. Creating containers with mounts is the dangerous part, and exactly what would have to be allowed. |
| Solver inside a long-running worker container | That container would need the database network and the solver together, so the solver would no longer be offline and isolated. There would also be no terminal for the typed approval. |
| Background daemon on the host | Has to be installed and supervised, and has nobody to type the approval. |
| Celery, Redis or another queue | One machine, one engineer, one solver at a time. `FOR UPDATE SKIP LOCKED` is enough, and the queue commits together with the audit trail. |
| Treat the API authorisation as the approval | The API has no authentication, so any program on the computer could start a solver. |
| Python packages on the host for the database steps | The project installs nothing on the host. |
| Reuse `simulation_runs` for live state | Its rows are append-only evidence. A separate table changes while the attempt is live, and the run is written once, at the end. |

## Consequences

- An engineer has to be present for every run. That is intended.
- The coordinator is a shell script. Rules that matter are therefore in `src/`, in the
  worker service and in PostgreSQL, and the script is exercised as a whole with a stub
  solver by `scripts/test-worker.sh`.
- Each database step starts a container, about two seconds each. That is small next to
  a solver run of ten minutes.
- Changing the code, case files, launch scripts, `compose.yaml`, OpenFOAM image or limits
  invalidates plans that were authorised earlier. They fail before launch, and a new
  execution is needed. The [exact list](../execution.md#what-ends-an-authorisation) is part
  of the design. Code is bound by content, because a commit says nothing about uncommitted
  changes.
- The images of the application and PostgreSQL are not bound. Their IDs change with every
  rebuild, even of identical content. The worker takes its own code from the working tree,
  which is bound.

## Not decided: unattended execution

Running without a person at the terminal is disabled, and there is no setting for it. It
would need at least authenticated identities, an authorisation that cannot be forged by
another local program, limits on cost and time, and a decision about who answers for a run
that nobody watched. That needs an ADR of its own.
