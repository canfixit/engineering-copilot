# Engineering Copilot

[![CI](https://github.com/canfixit/engineering-copilot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/canfixit/engineering-copilot/actions/workflows/ci.yml?query=branch%3Amain)

A small, fully scripted OpenFOAM workflow for flow over a NACA 0012 aerofoil. It
generates the geometry and mesh, checks the inputs, asks a person before starting
the solver, and refuses to compare results that have not converged.

It is the engineering foundation for a planned AI-assisted simulation tool. A local API
adds reviewed configurations, recorded decisions and results in PostgreSQL, and controlled
solver runs: each needs its own authorisation, and a person at the terminal who types the
approval. A local web workbench shows the results and records the decisions. The AI part does
not exist yet.

| Working now | Planned, not started |
|---|---|
| Geometry, mesh generation and mesh checks | AI translation of requests into case parameters |
| Hashed inputs and typed approval before solving | More angles and speeds |
| Convergence, force and moment checks | Mesh independence study, comparison with experiment |
| Plots and ParaView views, all in Docker | GPU acceleration, production deployment |
| [Local API](#application-api): proposals, decisions, evidence, comparison | Unattended solver runs |
| [Controlled execution](docs/execution.md): plan, authorisation, worker, recorded outcome | |
| [Workbench](docs/workbench.md): web interface to runs, evidence and comparisons of two runs, and to proposals, execution plans and decisions about them | |

| Pressure, 5° | Speed, 5° |
|---|---|
| ![Kinematic pressure at 5 degrees](results/baseline/figures/pressure-aoa5.png) | ![Speed at 5 degrees](results/baseline/figures/speed-aoa5.png) |

![Velocity vectors at 5 degrees, sampled along rows offset from the wall](results/baseline/figures/vectors-aoa5.png)

## Results

Re = 2,000,000, 30 m/s, 80,640 cells, k-omega SST with wall functions.

| | 0° | 5° |
|---|---:|---:|
| Lift coefficient, Cl | 6.005e-10 | 0.52721 |
| Drag coefficient, Cd | 0.0088058 | 0.0116359 |
| of which pressure drag | 0.0018717 | 0.0048815 |
| Criteria met from iteration | 563 | 715 |
| Minimum Cp | −0.409 at x/c = 0.123 | −1.756 at x/c = 0.0087 |
| Pressure moment about quarter chord, nose up | −1.1e-10 | 0.0033473 |
| Wall y+, min / mean / max | 1.9 / 48.7 / 64.1 | 1.7 / 49.3 / 78.7 |

Both runs meet the numerical acceptance criteria. **That is not physical
validation.** There is no mesh-independence study and no comparison with
experiment yet, and the 5° suction peak lies where y+ is too low for the wall
functions used. Read the [known limitations](docs/known-limitations.md) before
using these numbers.

For v0.1.0, both cases were solved again from a fresh clone and matched these results
exactly. For v0.3.0 they were solved through the application, again with an exact match. See
the release verification for [v0.1.0](docs/release-verification-v0.1.0.md) and
[v0.3.0](docs/release-verification-v0.3.0.md).

![Residual and force histories](results/baseline/figures/convergence.svg)
![Surface pressure and wall y+](results/baseline/figures/surface.svg)

Full-precision values are in [assessment.json](results/baseline/summaries/assessment.json)
and [moment.json](results/baseline/summaries/moment.json). OpenFOAM v1912 reports
pitching moment about −Z here, so nose up is positive. The same moment about +Z is
negative. See [pitching moment convention](docs/verification-and-validation.md#pitching-moment-convention).

## Quick start

You need Linux or WSL 2 with Bash, Git, Docker Engine 25 or later and Compose 2.24 or later.
Docker Desktop, a GPU and Node.js or Python on the host are not required. Your user has to be
able to run `docker`, which amounts to administrator rights on the computer.

### See the results in the workbench

This needs no solver and no OpenFOAM image. The builds need the network.

```bash
git clone https://github.com/canfixit/engineering-copilot.git
cd engineering-copilot
scripts/app.sh init              # create .env with random passwords
scripts/app.sh build
scripts/app.sh up                # API on http://127.0.0.1:8000/docs
scripts/app.sh import-baseline   # check and import the archived results
scripts/web.sh build
scripts/web.sh up                # workbench on http://127.0.0.1:8080
```

`scripts/web.sh stop` and `scripts/app.sh stop` remove the containers and keep the data.
Every clone on one computer uses the same Compose project and database. If there is an
installation already, these commands act on it. Do not run them from a second clone: use the
[isolated demonstration](docs/execution-demo.md), which has its own project and database, or
follow the [upgrade procedure](docs/development.md#upgrading-an-earlier-database).

To follow an attempt without CFD, do the [demonstration with a stub](docs/execution-demo.md),
and add the [workbench to it](docs/workbench.md#checks-in-a-browser). The
[captioned video](docs/workbench-demo.md) is described and transcribed there. The video file
is not in the repository.

### Run the CFD workflow

Run everything from the repository root.

```bash
scripts/build.sh                  # build the OpenFOAM and ParaView images
scripts/test.sh                   # run the tests, no solver involved
scripts/reproduce-plots.sh        # redraw the plots above from the published CSV files
scripts/generate-mesh.sh          # generate both cases and the mesh, then run checkMesh
```

To run the solver, pass the mesh directory printed by the last command. Each case
stops at a prompt and starts only if you type `RUN 0` or `RUN 5`. The baseline runs
took about 10 and 12 minutes on one CPU core.

```bash
scripts/run-case.sh evidence/mesh-<id> 0
scripts/run-case.sh evidence/mesh-<id> 5
scripts/assess.sh evidence/aoa0-<id> evidence/aoa5-<id>
scripts/verify-release.sh evidence/aoa0-<id> evidence/aoa5-<id> evidence/review-<id>
scripts/view.sh field evidence/aoa5-<id>/aoa5 vectors png
```

`verify-release.sh` compares your runs with the published results.

[Reproducibility](docs/reproducibility.md) covers every command and what has been
verified.

## What a result does and does not say

These are separate statements, and none follows from another:

| Statement | Meaning | For the 0° and 5° runs |
|---|---|---|
| Real or stub | A stub's numbers are made up. The application labels them `synthetic` and never compares them | Real solver |
| Completed | The solver ended without an error | Yes |
| Converged | The [acceptance criteria](#acceptance-criteria) on the iterations were met | Yes |
| Reproduces the baseline | A new run gave the published results, on the same computer | Yes |
| Physically validated | The results agree with measurements, and do not depend on the mesh | **No** |

## Security and approval limits

For one person on one computer. There is **no authentication**. The API and the workbench
listen on 127.0.0.1 only, so any user or program on the computer can read the records and record
a decision. Do not publish a port on another address. Approving a configuration and authorising
a plan never start a solver. That takes `scripts/worker.sh run` or `scripts/run-case.sh` in a
terminal, and a typed phrase bound to the inputs. The phrase shows that it was typed there, not by
whom. See the [known limitations](docs/known-limitations.md#application).

## Application API

A FastAPI service with PostgreSQL, for one person on one computer. It checks proposed
configurations, records approvals bound to the exact solver inputs, and serves results
with their evidence. **It cannot start a solver, and it has no authentication.**

```bash
scripts/app.sh init              # create .env with random passwords
scripts/app.sh build
scripts/app.sh up                # http://127.0.0.1:8000/docs
scripts/app.sh import-baseline   # verify and import the results above
scripts/app.sh stop              # the data is kept
```

An approved configuration can be run once that has been requested in the workbench or through the API:

```bash
scripts/worker.sh prepare        # mesh it and write an execution plan to review
scripts/worker.sh run            # after authorising and queueing the plan
```

The second command must be run from a terminal and asks for the same typed approval as
`run-case.sh`. [Execution](docs/execution.md) explains the steps, the evidence and recovery
after a failure. The [demonstration](docs/execution-demo.md) goes through all of it with a
stub and no CFD.

[Development](docs/development.md) covers tests, backup and restore, and the
[API guide](docs/api.md) has a worked example with curl. The [workflow](docs/workflow.md)
explains proposals, approvals and withheld comparisons, and the
[database](docs/database.md) page has the schema.

### Workbench

A web interface to the same records. It can record projects, cases, proposals, requests for an
execution, and the decisions about a configuration and a plan. It cannot start a solver. It can also ask the API to
compare two runs, which stores nothing. It needs the API above.

```bash
scripts/web.sh build
scripts/web.sh up                # http://127.0.0.1:8080
```

![Workbench with the archived 5 degree run](docs/images/workbench/archived-pressure.webp)

[Workbench](docs/workbench.md) explains what it shows and how to develop it.

## How it works

```mermaid
flowchart TB
    A[Case file and template] --> B[Generate inputs and mesh]
    B --> C{checkMesh passes?}
    C -- no --> X[Stop]
    C -- yes --> D[SHA-256 manifest]
    D --> E{Inputs unchanged<br>and person approves?}
    E -- no --> X
    E -- yes --> F[simpleFoam]
    F --> G{Both runs converged and<br>pressure forces agree?}
    G -- no --> W[Comparison withheld]
    G -- yes --> R[Comparison, plots, CSV]
```

| Path | Contents |
|---|---|
| `cases/naca0012/` | OpenFOAM template and the 0° and 5° case files |
| `src/` | Geometry, meshing, simulation, validation and post-processing |
| `backend/` | API, database migrations and their tests |
| `frontend/` | Workbench and its tests |
| `scripts/` | The commands above, each running in a restricted container |
| `docker/` | OpenFOAM and ParaView images, PostgreSQL roles |
| `tests/` | Deterministic tests |
| `results/baseline/` | Published data, figures, summaries and provenance |
| `evidence/examples/` | Extracts from failed, successful and unapproved runs |

[Architecture](docs/architecture.md) describes the modules, evidence layout and
container restrictions.

## Method in brief

- **Geometry.** Sharp-trailing-edge NACA 0012 from the
  [Turbulence Modeling Resource](https://tmbwg.github.io/turbmodels/naca0012_val.html),
  1 m chord, 160 straight segments per side. That reference case uses Re = 6 million.
  This one uses 2 million, so its published data are not directly comparable.
- **Solver.** Steady incompressible `simpleFoam`, OpenFOAM v1912 patch 200626,
  2,000 iterations.
- **Angle of attack.** The aerofoil and mesh stay fixed. The freestream and the
  lift and drag axes rotate together, so both cases share one mesh.
- **Reference values.** ρ = 1.225 kg/m³, ν = 1.5e-5 m²/s, area 1 m².
- **Boundaries.** Freestream velocity and pressure in the farfield, zero gauge
  pressure at the outlet, no slip and wall functions on the aerofoil.

Schemes, turbulence inputs and all boundary conditions are in the
[engineering methodology](docs/engineering-methodology.md).

## Acceptance criteria

Every one of the final 100 consecutive iterations must satisfy:

| Quantity | Limit |
|---|---:|
| Pressure initial residual | below 1e-4 |
| Ux, Uy, k and omega initial residuals | below 1e-5 |
| Peak-to-peak Cl | below 0.001 |
| Peak-to-peak Cd | below 0.0001 |

The run must also exit cleanly with a complete, finite history. The pressure force
is then integrated separately from the mesh and pressure field and must match
OpenFOAM's pressure coefficients within 1e-5. If either run fails any check, no
comparison is reported. See [verification and validation](docs/verification-and-validation.md).

Approval is tied to the reviewed files: any change to the inputs, manifest or command
between review and launch stops the run. Failed, interrupted and unstartable solvers
all leave an exit record. The tests and CI exercise these paths with a stub, never the
real solver.

## Two failures that shaped the workflow

**The first mesh was unusable.** It targeted a wall-resolved boundary layer with a
10 µm first cell, and `checkMesh` rejected it. The revised mesh moves to wall
functions. The full case study is in the
[methodology](docs/engineering-methodology.md#case-study-rejecting-the-first-mesh).

| | Original | Revised |
|---|---:|---:|
| Cells | 49,152 | 80,640 |
| Maximum aspect ratio | 287,609 | 23.86 |
| Minimum cell determinant | 1.53e-11 | 0.001902 |
| Cells with determinant below 0.001 | 10,064 | 0 |
| checkMesh | 2 checks failed | passed |

| Original trailing edge | Revised trailing edge |
|---|---|
| ![Original mesh with highly compressed layers](results/baseline/figures/mesh-original-trailing-edge.png) | ![Revised mesh](results/baseline/figures/mesh-revised-trailing-edge.png) |

**The first solver run stopped immediately** because the farfield pressure condition
lacked a required entry. The log, exit code and approval record were kept, the
condition was corrected, and pre-launch verification now checks for it.
[Read the log](evidence/examples/failed-boundary-condition/simpleFoam.log).

## Next steps

A mesh-independence study and comparison with experiment. See the
[roadmap](docs/roadmap.md).

## Licence

| Material | Licence |
|---|---|
| Original code: `src/`, `backend/`, `frontend/`, `scripts/`, `tests/`, `docker/`, Compose and `case.json` files | [Apache-2.0](LICENSE) |
| Original documentation, figures and results: Markdown files, `docs/`, `results/`, `evidence/examples/` | [CC BY 4.0](LICENSES/CC-BY-4.0.txt) |
| OpenFOAM dictionaries: `cases/naca0012/template/` | [GPL-3.0-or-later](LICENSES/GPL-3.0-or-later.txt) |

The dictionaries closely resemble OpenFOAM's GPL-licensed tutorials, so they keep
that licence. The [comparison](cases/naca0012/README.md) is recorded. The OpenFOAM
banner in the example logs belongs to its owners. OpenFOAM and ParaView are installed
when you build the images and are not distributed here. See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

To credit the results: "Engineering Copilot, Haibin Li, CC BY 4.0", with a link to
this repository and a note of any changes.
