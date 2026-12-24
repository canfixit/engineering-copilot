# Architecture

The project is a set of Python 3.12 modules with no third-party Python packages,
called by short shell scripts that start restricted containers.

## Modules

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

## Evidence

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

## Approval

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

All containers run as the calling user with no network, no Linux capabilities, no
privilege escalation and a read-only root filesystem. Source and inputs are mounted
read-only. Only the new output directory is writable. No container is privileged or
sees the Docker socket.

The ParaView window mounts the WSLg X11 socket. X11 clients can observe each other,
so open only trusted cases and scripts in that mode. PNG mode uses a virtual display
inside the container and needs no socket.
