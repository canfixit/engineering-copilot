# Release verification: v0.1.0

**Result: pass.** On 24 December 2026 the full workflow was run from a fresh GitHub
clone, including two new solver runs. The new runs reproduce the archived baseline
exactly.

This shows that the workflow is repeatable. It does not show that the results are
physically accurate. See [what this does not show](#what-this-does-not-show).

## What was verified

| | |
|---|---|
| Release candidate | `1fd887aab64feae094d3b508fb0e582220682404` |
| Source | New clone from GitHub, no local changes, no copied meshes or results |
| Changes after the candidate | Documentation only |
| Historical runs | 23 December 2026, before this repository was assembled |
| New runs | 24 December 2026, each approved by a person typing `RUN 0` or `RUN 5` |

## Lift and drag

| | Historical | New | Absolute difference | Tolerance | Result |
|---|---:|---:|---:|---:|---|
| Cl, 0° | 6.00465653565e-10 | 6.00465653565e-10 | 0 | 1e-5 | Pass |
| Cd, 0° | 0.00880579891091 | 0.00880579891091 | 0 | 1e-6 | Pass |
| Cl, 5° | 0.527213642142 | 0.527213642142 | 0 | 1e-5 | Pass |
| Cd, 5° | 0.0116358902154 | 0.0116358902154 | 0 | 1e-6 | Pass |

A difference of 0 means equal in every digit OpenFOAM wrote. To rule out a comparison
of the old data with itself, the raw output was also compared directly:

- All seven final fields at each angle (U, p, k, omega, nut, phi and y+) are
  byte-identical to those of the historical runs.
- The solver logs are identical apart from dates, times, host, process and case lines.
- The assessment files, CSV files, plots and all six field figures are byte-identical
  to those published in `results/baseline/`.

## Surface pressure and wall resolution

| | Historical | New | Difference | Tolerance | Result |
|---|---:|---:|---:|---:|---|
| Minimum Cp, 0° | −0.409284221504 | −0.409284221504 | 0 | 1e-3 | Pass |
| Minimum Cp, 5° | −1.755877962253 | −1.755877962253 | 0 | 1e-3 | Pass |
| Mean y+, 0° | 48.6892450306 | 48.6892450306 | 0 | 0.1% | Pass |
| Mean y+, 5° | 49.320396037 | 49.320396037 | 0 | 0.1% | Pass |

The low-y+ region near the leading edge is also unchanged: 23 of 160 faces on each side
at 0°, and 23 upper and 25 lower at 5°. The 5° suction peak still lies inside it.

## Independent force and moment checks

Pressure is integrated from the new mesh and pressure field and compared with
OpenFOAM's pressure part.

| | OpenFOAM | Independent | Absolute difference | Tolerance | Result |
|---|---:|---:|---:|---:|---|
| Cl, 0° | 6.03681699e-10 | 6.03721763e-10 | 4.0e-14 | 1e-5 | Pass |
| Cd, 0° | 0.00187167965426 | 0.00187167965425 | 1.1e-14 | 1e-5 | Pass |
| Moment about −Z, 0° | −1.13361396e-10 | −1.13348998e-10 | 1.2e-14 | 1e-5 | Pass |
| Cl, 5° | 0.527798513524 | 0.527798513524 | 2.1e-13 | 1e-5 | Pass |
| Cd, 5° | 0.00488149167761 | 0.00488149167762 | 6.8e-15 | 1e-5 | Pass |
| Moment about −Z, 5° | 0.00334727872967 | 0.00334727872968 | 5.1e-15 | 1e-5 | Pass |

## Convergence of the new runs

Largest value over the final 100 iterations:

| | Limit | 0° | 5° |
|---|---:|---:|---:|
| p residual | 1e-4 | 3.93e-8 | 5.39e-9 |
| Ux residual | 1e-5 | 1.15e-10 | 1.04e-10 |
| Uy residual | 1e-5 | 1.82e-10 | 1.10e-10 |
| k residual | 1e-5 | 9.06e-11 | 1.00e-10 |
| omega residual | 1e-5 | 8.55e-11 | 9.78e-11 |
| Peak-to-peak Cl | 1e-3 | 1.35e-10 | 5.29e-9 |
| Peak-to-peak Cd | 1e-4 | 6.07e-12 | 3.51e-10 |
| Continuity error, sum local | 1e-6 | 1.75e-12 | 9.41e-12 |
| Criteria met from iteration | | 563 | 715 |

Both runs completed 2,000 iterations and exited cleanly. The criteria are met from the
same iterations as in the historical runs. At 0°, pressure is symmetric to 6.8e-9 and
velocity to 1.7e-8, against a limit of 1e-5. A 50-iteration history was correctly
withheld from comparison.

All tolerances were set before the new runs.

## Other checks

| Check | Result |
|---|---|
| Uncached image builds | Pass |
| Test suite | 72 tests pass |
| Inputs and mesh, 19 files per case | SHA-256 identical to the baseline |
| `checkMesh` | Pass, 80,640 cells |
| Original mesh | Rejected, as documented |
| Approval paths, with a stub solver | Pass |
| Redrawn plots | Identical to those published |
| CI on the release candidate | Pass for [push](https://github.com/canfixit/engineering-copilot/actions/runs/51555513462) and [pull request](https://github.com/canfixit/engineering-copilot/actions/runs/51555522563) |

## Environment

| | |
|---|---|
| Computer | Intel Core i7-8550U, x86-64, one core per run |
| Host | Ubuntu 26.04.1 under WSL 2, Docker Engine 29.10.1 |
| OpenFOAM | v1912 patch 200626, Debian package 1912.200626-1+b1 |
| ParaView | Debian package 5.11.0+dfsg-1+b1 |
| Python | 3.12.16 |
| OpenFOAM base image | `python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2` |
| ParaView base image | `debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e` |
| OpenFOAM image, local build | `sha256:baf77cf42d6e6500992a8cc5095ea035a3bfed363c074cc3d132a8faf1f0e3c9` |
| ParaView image, local build | `sha256:836f1ebf6781e93eafeaa78ca52e2a226088930dab761e658f075b1c9b1eac35` |
| Input manifest | `0f333bdbbb26685d3322626af82aec933b81c009050c0d9777ef94924c16ef86` |

The historical runs used a different local build of the OpenFOAM image, with the same
OpenFOAM package version.

| Step | Time |
|---|---:|
| OpenFOAM image, uncached | 54 s |
| ParaView image, uncached | 6 min 33 s |
| Solver, 0° (historical 609 s) | 584 s |
| Solver, 5° (historical 699 s) | 786 s |

## Commands

```bash
git clone https://github.com/canfixit/engineering-copilot.git
cd engineering-copilot
git checkout 1fd887aab64feae094d3b508fb0e582220682404
scripts/build.sh openfoam --no-cache
scripts/build.sh paraview --no-cache
scripts/test.sh
scripts/reproduce-plots.sh
scripts/generate-mesh.sh
scripts/run-case.sh evidence/mesh-20261224T092834Z-106432 0
scripts/run-case.sh evidence/mesh-20261224T092834Z-106432 5
scripts/assess.sh evidence/aoa0-20261224T093649Z-114140 evidence/aoa5-20261224T095541Z-119299
scripts/verify-release.sh evidence/aoa0-20261224T093649Z-114140 \
    evidence/aoa5-20261224T095541Z-119299 evidence/review-20261224T101835Z-125830
```

`scripts/view.sh field` was then run for `p`, `U` and `vectors` at both angles. Directory
names contain the time of each run and will differ for you. The raw output, about 70 MB
per case, is kept locally and is not in the repository.

## What this does not show

- **Accuracy.** Converged and repeatable results can still be physically wrong. There is
  no comparison with experiment.
- **Mesh independence.** There is one usable mesh, and its effect on the results has not
  been measured.
- **Leading-edge accuracy.** The 5° suction peak lies where y+ is too low for the wall
  functions used.
- **Agreement on other computers.** The historical and new runs used the same computer.
  Other processors may give small differences, which the tolerances above are meant to
  allow for.

This release is suitable as a demonstration of a reproducible CFD workflow, within the
[known limitations](known-limitations.md).
