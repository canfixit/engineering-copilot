# Reproducibility

This page covers the command-line CFD workflow. For the API see
[development](development.md).

## Requirements

- Linux or WSL 2 with Docker Engine on x86-64. Docker Desktop is not needed.
- Network access while building images. Nothing afterwards uses the network.
- About 4 GB of disk for images and 70 MB per solved case.
- WSLg only for the interactive ParaView window.

## Commands

| Command | Purpose |
|---|---|
| `scripts/build.sh [openfoam\|paraview\|all] [--no-cache]` | Build images |
| `scripts/test.sh [-v]` | Run the tests |
| `scripts/generate-mesh.sh [revised\|original]` | Generate and check a mesh. `original` is expected to fail. |
| `scripts/diagnose-mesh.sh evidence/mesh-<id>/aoa0` | Quality summary and location of flagged cells |
| `scripts/run-case.sh evidence/mesh-<id> 0\|5` | Verify, ask for approval, solve |
| `scripts/assess.sh <0° run> <5° run>` | Assess and compare |
| `scripts/verify-release.sh <0° run> <5° run> <review>` | Compare fresh runs with the published baseline |
| `scripts/check-mesh-variants.sh` | Confirm the baseline mesh and the rejection of the original |
| `scripts/test-approval.sh evidence/mesh-<id>` | Exercise the approval paths with a stub solver |
| `scripts/test-paraview.sh` | Confirm off-screen rendering |
| `scripts/check_repository.py` | Check tracked files, links and licence headers |
| `scripts/reproduce-plots.sh` | Redraw and compare the published SVG plots |
| `scripts/view.sh mesh <case> [airfoil\|leading\|trailing\|wake\|domain] [gui\|png]` | Mesh views |
| `scripts/view.sh field <case> [p\|U\|vectors] [gui\|png]` | Field views |

`<case>` is a directory such as `evidence/aoa5-<id>/aoa5`. To use other images, set
`OPENFOAM_IMAGE` or `PARAVIEW_IMAGE` to a tag or ID.

## Continuous integration

[GitHub Actions](../.github/workflows/ci.yml) runs on pull requests to `main` and on
pushes to `main`. It lints the repository, builds both images, runs the tests, checks
both mesh variants, redraws the published plots and exercises the approval paths with
a stub solver. It also tests the API with a real PostgreSQL, including migrations,
restart, backup and restore, and the execution worker with a stub solver. It never runs
the real solver, which needs a person's approval.

## What is pinned

Base images are pinned by digest, and OpenFOAM and ParaView by Debian package
version. Their dependencies come from the current Debian Bookworm archive, so a later
rebuild can differ slightly. If Debian replaces a pinned package, the build stops
instead of silently changing version. Each run records the image ID it used.

The images that produced the baseline were local builds.
[provenance.json](../results/baseline/provenance/provenance.json) records their IDs,
package versions, run times and the hash of every published file.

## What has been verified

On 24 December 2026, using newly built images:

| Check | Result |
|---|---|
| Regenerated inputs and mesh for both solved cases | Identical SHA-256, 19 files each |
| Regenerated original mesh | Identical, rejected by `checkMesh` as before |
| Reassessment of the original solver output | JSON, CSV and SVG byte-identical |
| All 5° field figures, both vector figures and both revised-mesh figures | PNG byte-identical |
| Near-wall velocity samples | Within 6e-16 of the originals |
| Approved path through `run-case.sh`, with a stub in place of `simpleFoam` | Success, solver failure and tampered inputs all handled and recorded correctly |
| Approval prompt | Cancelling, a missing terminal and outdated inputs all stop before the solver |
| Both cases solved again from a fresh clone | Final fields byte-identical to the original runs |

The [v0.1.0 release verification](release-verification-v0.1.0.md) has the full
comparison, environment and commands. On 26 December 2026 both cases were solved once more,
through the application, with the [same result](release-verification-v0.3.0.md).

**Not verified:** results on another computer. All runs used the same one. Other processors may give small differences, so `verify-release.sh` compares
within fixed tolerances instead of requiring identical files.

The 0° pressure and speed figures and the original mesh figure were rendered on
24 December 2026 from the original data, because no still images had been saved.
