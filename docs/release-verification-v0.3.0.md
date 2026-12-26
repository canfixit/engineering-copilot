# Release verification: v0.3.0

**Result: pass.** On 26 December 2026 both cases were solved with the real solver through
the application for the first time. Each run had its own authorisation and an approval typed
by a person. Both converged and reproduce the archived baseline exactly.

This shows that the application runs the solver as the command line does, and records it
correctly. It does not show that the results are physically accurate.

## What each kind of evidence shows

| Evidence | Result | What it shows |
|---|---|---|
| Real-solver acceptance | Pass, two runs | The controlled workflow works with OpenFOAM, from request to recorded outcome |
| Automated tests with a stub solver | Pass | Refusals, failures, interruption and recovery behave as documented. They involve no CFD. |
| Numerical convergence | Both runs `converged` | The iterations settled within the [criteria](verification-and-validation.md#convergence) |
| Baseline reproduction | Exact | The same inputs give the same numbers on the same computer |
| Physical validation | **Not done**, `not_validated` | Nothing yet says how close the numbers are to reality |

## What was run

The [acceptance procedure](solver-acceptance.md), at commit
`e19b6df6c255fafc153760669e47457e475363a1` without local changes.

| | 0° | 5° |
|---|---|---|
| Execution | `7ca52e1f-8b3d-482f-a26f-15b2fc453566` | `bb811afa-76e6-4d55-afb8-f8f196141232` |
| Plan, SHA-256 | `69c9bed98dd0…` | `3ebe66dff2cf…` |
| Typed approval, UTC | `RUN 0`, 05:56:46 | `RUN 5`, 06:09:26 |
| Outcome | `COMPLETED`, exit code 0 | `COMPLETED`, exit code 0 |
| Result origin | `executed`, the packaged solver | `executed`, the packaged solver |
| Solver time | 616 s | 731 s |

Later commits added `scripts/compare-executions.sh`, which was then used to compare these two
runs, its tests, and documentation. They changed none of the files that an authorisation
[binds](execution.md#what-ends-an-authorisation).

## Results

| | 0° | 5° | Difference |
|---|---:|---:|---:|
| Cl | 6.00465653565e-10 | 0.527213642142 | 0.527214 |
| Cd | 0.00880579891091 | 0.0116358902154 | 0.00283009, +32.14% |
| Iterations | 2,000 | 2,000 | |
| Criteria met from iteration | 563 | 715 | |

The relative change in lift is omitted, because lift at 0° is effectively zero.

## Comparison with the baseline

`scripts/verify-release.sh` passed all 44 checks, 23 at 0° and 21 at 5°, within tolerances
that have not changed since v0.1.0. Cl, Cd, minimum Cp and mean y+ differ by 0 from the
baseline, and the criteria are met from the same iterations.

The files were also compared directly. Byte-identical to the baseline are:

- all 19 input and mesh files of each case
- the residual and force histories, and the wall data, in `results/baseline/data/`
- the raw force coefficients and all seven final fields (U, p, k, omega, nut, phi and y+) of
  the original runs, which are kept locally

## Records

| Check | Result |
|---|---|
| The plan on disk, the authorisation and the typed approval name the same execution and plan hash | Pass, both |
| Every file in the two provenance records, 84 each, has its recorded SHA-256 | Pass, 168 of 168 |
| The audit trail has each of the eight steps once, made by the role that may make it | Pass, both |
| The database backup restores into an empty PostgreSQL and equals the live records | Pass |
| The archive of the execution files equals the originals | Pass, 294 files |

The database lists 85 files for each run. The extra one is the provenance record itself.

## Environment

| | |
|---|---|
| Computer | Intel Core i7-8550U, x86-64, the same as for the baseline |
| Host | WSL 2, Docker Engine 29.10.1 |
| OpenFOAM | v1912 patch 200626, Debian package 1912.200626-1+b1 |
| OpenFOAM image, local build | `sha256:1f2ac4d0a376d385bc827fbaf15447bb2ca6e90d29f4b880ec3efa11491be0a1` |
| Limits of the solver container | 4 GB of memory, 2 processors, 256 processes |
| Input manifest | `0f333bdbbb26685d3322626af82aec933b81c009050c0d9777ef94924c16ef86`, as for v0.1.0 |

The execution files, fields and database backups stay on that computer and are not in the
repository. To repeat the acceptance, follow the [procedure](solver-acceptance.md).

## What this does not show

- **Accuracy.** There is no comparison with experiment.
- **Mesh independence.** There is one usable mesh, and its effect has not been measured.
- **Transition.** The flow is assumed fully turbulent.
- **Leading-edge accuracy.** The wall functions are used where y+ is too low: on 23 faces of
  each side at 0°, and on 23 upper and 25 lower faces at 5°. The 5° suction peak lies there,
  at y+ 3.4, which affects lift and pressure drag by an unknown amount.
- **Agreement on other computers.** All runs so far used the same one.
- **Failures with the real solver.** Interruption, crashes and recovery were tested with the
  stub only.

See the [known limitations](known-limitations.md).
