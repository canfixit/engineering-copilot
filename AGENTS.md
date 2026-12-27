# Working on this repository

A small, reproducible OpenFOAM workflow for a mechanical engineer, built around a
public NACA 0012 case. It is the engineering core for a planned AI-assisted
simulation application. `backend/` holds its local API, which reviews configurations and
executions and serves results but cannot run a solver. `scripts/worker.sh` launches
authorised executions from a person's terminal. `frontend/` is the local workbench.
The AI is not started.
See `docs/architecture.md`, `docs/execution.md`, `docs/workbench.md` and `docs/roadmap.md`.

## Approval

- Never start the flow solver without explicit human approval for that specific case.
  Show the proposed parameters and changes first.
- `scripts/run-case.sh` enforces this with a typed phrase bound to the input hashes.
  Do not bypass, automate or pre-answer the prompt. Tests use a stub, never the
  real solver.
- A configuration approval in the API never authorises a solver run. An execution
  authorisation covers one attempt with one exact plan, and never replaces the typed phrase.
- Never run `scripts/worker.sh run` with the real image on your own. Unattended execution is
  disabled, and enabling it needs a new architecture decision.
- A plan binds the files in `BOUND` in `src/simulation/launch.py`. Add any new file that can
  influence a launch or its record.
- Never launch an execution again after an uncertain outcome. A retry is a new execution
  with a new authorisation.
- A natural-language request may only become validated parameters for a known case
  template. It never becomes free-form solver input or commands.

## Engineering

- Record for every case: source, mesh, chord, units, fluid properties, Reynolds
  number, boundary conditions, turbulence assumptions and force reference values.
- Use identical reference values across compared cases, with lift and drag axes
  aligned to the freestream. State the axis and sign with any moment.
- Define convergence criteria before interpreting results. Do not relax those in
  `src/validation/convergence.py` to make a run pass.
- Compare lift and drag only when both runs pass. Otherwise withhold the comparison
  and say why. Keep a demonstration of an unconverged case.
- Present residuals and force histories along with pressure or velocity fields.
- Distinguish numerical convergence from physical validation in all text.
- Document missing prerequisites and unresolved assumptions.

## Docker isolation

- Run every engineering tool, test and plot in Docker through `scripts/`.
- Use Docker Engine in WSL or Linux. Do not require Docker Desktop.
- Keep containers offline, unprivileged, without capabilities, on a read-only root,
  with inputs read-only and one writable output directory.
- The API, PostgreSQL and the worker's database steps are the exception to offline
  containers: the API is published on localhost only, the others never. Never mount the
  Docker socket. Only scripts on the host start containers.
- Keep the CPU workflow independent of GPU hardware. Defer GPU acceleration and wider
  CAD integration until the basic workflow is validated.
- Preserve existing installations and unrelated projects on the host.

## Workbench

- Follow [ADR 0002](docs/adr/0002-workbench-workflow.md). Keep GET and HEAD reads
  and literal non-storing `POST /api/v1/comparisons`. Permit only the listed M10.5
  workflow POSTs once the proxy and direct API controls pass. Any extension needs
  a new ADR. Never give the interface worker or launch access.
- Enforce identical raw targets, canonical IDs, original Host, same-origin and JSON
  rules in `frontend/nginx.conf` and `frontend/vite.config.ts`. Test both with
  `scripts/test-web.sh`. Keep legitimate direct nonbrowser clients working.
- Show the unauthenticated local label. Use API template data and reviewed hashes.
  Keep one idempotency key per intent and reconcile uncertain outcomes before acting.
- For M10.5 check BOUND before edits. Stop for Haibin before changes affecting
  pending authorisations. Use disposable isolated test databases only.
  Codex alone maintains `docs/reviews/STATUS.md` from task handoffs.
- Only the API decides whether two runs can be compared, and only it calculates differences.
- Show only what the API returned. Never add sample values, restate engineering limits or
  calculate results in the browser. Say when something is missing, and why.
- Keep origin, execution, convergence and physical validation as separate statements.
- `compose.yaml` is bound by execution plans. Workbench services stay in `compose.web.yaml`.

## Evidence

- Save inputs, commands, solver version, image ID, logs, residuals and force histories
  for every run, including failed ones.
- Never edit, regenerate or overwrite files under `results/baseline/` or an existing
  `evidence/` run. New work goes to a new directory, and derived files are added
  with their origin in `provenance.json`.
- Label synthetic or stub data clearly and keep it apart from solver output. It must never
  be recorded as `executed` or become eligible for comparison.
- Use public or synthetic data only. Keep credentials, personal paths and personal
  material out.

## Before committing

- Run `scripts/test.sh`, and for `backend/` changes `scripts/test-backend.sh` and
  `scripts/test-app.sh`. For `frontend/` changes run `scripts/test-frontend.sh` and
  `scripts/test-web.sh`. After an API change also run `scripts/frontend-types.sh`. For changes to execution, also run `scripts/test-worker.sh`. Generated inputs must match the hashes of the solved
  baseline, so an intentional change to the case needs a new baseline and provenance.
- Keep engineering limits in `src/`. The API imports them and must not restate them.
- Never edit an applied migration. Add a new one.
- Put an SPDX header in new code. Do not copy OpenFOAM source or tutorial content into
  Apache-licensed files.
