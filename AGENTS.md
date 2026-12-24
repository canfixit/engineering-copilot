# Working on this repository

A reproducible OpenFOAM workflow for a public NACA 0012 case, intended to become
the engineering core of an AI-assisted simulation application. The application
itself is not started. See `docs/roadmap.md`.

## Rules

- Never start the flow solver without explicit human approval for that specific
  case. `scripts/run-case.sh` enforces this with a typed phrase. Do not bypass,
  automate or pre-answer the prompt.
- Never edit, regenerate or overwrite anything under `results/baseline/` or an
  existing `evidence/` run. New work writes to a new directory.
- Do not relax the acceptance criteria in `src/validation/convergence.py` to make
  a run pass. Compare lift and drag only when both runs pass.
- Distinguish numerical convergence from physical validation in all text.
- Clearly separate synthetic test data from solver output.
- Use public or synthetic data only. Keep credentials and personal paths out.

## Practice

- Run every engineering tool, test and plot in Docker through `scripts/`.
- Keep the CPU workflow independent of GPU hardware.
- Record source, mesh, units, fluid properties, boundary conditions, solver
  version, commands, logs and histories for each run.
- Run `scripts/test.sh` before committing. The regression tests require generated
  inputs to match the hashes of the solved baseline, so an intentional change to
  the case needs a new baseline and a new provenance record.
