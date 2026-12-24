# Working on this repository

A small, reproducible OpenFOAM workflow for a mechanical engineer, built around a
public NACA 0012 case. It is the engineering core for a planned AI-assisted
simulation application. `backend/` holds its local API, which reviews configurations and
serves archived results but cannot run a solver. The AI and web interface are not
started. See `docs/architecture.md` and `docs/roadmap.md`.

## Approval

- Never start the flow solver without explicit human approval for that specific case.
  Show the proposed parameters and changes first.
- `scripts/run-case.sh` enforces this with a typed phrase bound to the input hashes.
  Do not bypass, automate or pre-answer the prompt. Tests use a stub, never the
  real solver.
- An approval in the API covers a configuration only. It never authorises a solver run.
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
- The API and PostgreSQL are the exception to offline containers: the API is published
  on localhost only and PostgreSQL is never published. Never mount the Docker socket.
- Keep the CPU workflow independent of GPU hardware. Defer GPU acceleration and wider
  CAD integration until the basic workflow is validated.
- Preserve existing installations and unrelated projects on the host.

## Evidence

- Save inputs, commands, solver version, image ID, logs, residuals and force histories
  for every run, including failed ones.
- Never edit, regenerate or overwrite files under `results/baseline/` or an existing
  `evidence/` run. New work goes to a new directory, and derived files are added
  with their origin in `provenance.json`.
- Label synthetic or stub data clearly and keep it apart from solver output.
- Use public or synthetic data only. Keep credentials, personal paths and personal
  material out.

## Before committing

- Run `scripts/test.sh`, and for `backend/` changes `scripts/test-backend.sh` and
  `scripts/test-app.sh`. Generated inputs must match the hashes of the solved
  baseline, so an intentional change to the case needs a new baseline and provenance.
- Keep engineering limits in `src/`. The API imports them and must not restate them.
- Never edit an applied migration. Add a new one.
- Put an SPDX header in new code. Do not copy OpenFOAM source or tutorial content into
  Apache-licensed files.
