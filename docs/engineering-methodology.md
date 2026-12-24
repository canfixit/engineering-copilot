# Engineering methodology

## Case

| Quantity | Value |
|---|---|
| Section | NACA 0012, sharp trailing edge, maximum thickness about 11.9% |
| Chord, span, reference area | 1 m, 1 m, 1 m² |
| Freestream speed | 30 m/s |
| Density, kinematic viscosity | 1.225 kg/m³, 1.5e-5 m²/s |
| Reynolds number | 30 × 1 / 1.5e-5 = 2,000,000 |
| Dynamic pressure | 551.25 Pa (450 m²/s² kinematic) |
| Angles of attack | 0° and 5° |

The profile is the corrected equation from the
[Turbulence Modeling Resource](https://tmbwg.github.io/turbmodels/naca0012_val.html).
It is the original section extended to a sharp trailing edge and rescaled to unit
chord. The wall is 160 cosine-spaced straight segments per side.

At angle α the freestream is 30(cos α, sin α), the drag axis (cos α, sin α) and the
lift axis (−sin α, cos α). The aerofoil does not move.

Moments are taken about the quarter chord. The case file contains
`pitchAxis (0 0 1)`, but OpenFOAM v1912 ignores that entry and reports about
(0 0 −1), so positive `CmPitch` is nose up. The entry stays in the template because
the file is part of the hashed baseline. See
[pitching moment convention](verification-and-validation.md#pitching-moment-convention).

## Mesh

A structured C-grid, one cell thick. The farfield is 20 m from the aerofoil
upstream and at the sides, and the outlet is 30 m behind the trailing edge.

| | Original | Revised |
|---|---:|---:|
| Intervals per surface side | 160 | 160 |
| Intervals per wake side | 96 | 200 |
| Radial layers | 96 | 112 |
| First layer on the aerofoil | 10 µm | 1.5 mm |
| First layer at the outlet | 10 µm | 49.5 mm |

### Case study: rejecting the first mesh

The first design aimed for y+ near 1 with a uniform 10 µm first layer.
`blockMesh` succeeded, but `checkMesh` failed two checks.

| | Original | Revised |
|---|---:|---:|
| Cells | 49,152 | 80,640 |
| Maximum aspect ratio | 287,608.7 | 23.861 |
| High-aspect-ratio cells | 2,536 | 0 |
| Minimum determinant | 1.53e-11 | 0.0019018 |
| Cells with determinant below 0.001 | 10,064 | 0 |
| Maximum non-orthogonality | 32.0° | 44.9° |
| Maximum skewness | 1.45 | 1.04 |

**Diagnosis.** The flagged cells touched 306 of the 320 wall faces, but 3,398 of
the 10,064 lay more than one chord behind the trailing edge. The worst cell was near
the outlet at x = 29.6 m. The 10 µm layer needed at the wall continued along the
whole wake, where cells are up to about 3 m long.

**Change.** The first layer now grows from 1.5 mm on the aerofoil to 49.5 mm at the
outlet. The wake has twice the streamwise resolution, and the farfield points were
redistributed.

**Cost.** This changed the physics being modelled, not just the mesh. A 1.5 mm layer
cannot resolve the viscous sublayer, so the wall treatment moved to wall functions:

| Field | Original | Revised |
|---|---|---|
| k | fixed 1e-12 | `kqRWallFunction` |
| omega | `omegaWallFunction` | `omegaWallFunction` |
| nut | `nutLowReWallFunction` | `nutkWallFunction` |

The original mesh was never solved, so there is no force comparison between the two
treatments. Both generators are kept. `scripts/generate-mesh.sh original` reproduces
the failure.

## Boundary conditions

| | Aerofoil | Farfield | Outlet |
|---|---|---|---|
| U | no slip | `freestream` | zero gradient |
| p | zero gradient | `freestreamPressure`, 0 | fixed 0 |
| k | wall function | `freestream`, 0.00135 m²/s² | zero gradient |
| omega | wall function | `freestream`, 6.708 1/s | zero gradient |
| nut | wall function | calculated | calculated |

The front and back planes are `empty`, making the case two-dimensional. Pressure is
kinematic and gauge. The inlet turbulence corresponds to 0.1% intensity and a 0.01 m
length scale. These are assumptions, and sensitivity to them has not been tested.

The first solver run failed because the farfield pressure condition had no
`freestreamValue`. The template now includes it, and no other input changed between
the failed and successful 0° runs.

## Numerics

- Steady SIMPLE with one non-orthogonal correction, serial.
- k-omega SST, fully turbulent. Transition is not modelled.
- Momentum convection: bounded second-order linear upwind.
- Turbulence convection: bounded first-order upwind.
- Gradients and Laplacians: linear, with non-orthogonal correction.
- Relaxation: 0.3 for p, 0.7 for U, 0.6 for k and omega.
- 2,000 iterations. Forces are written every iteration, fields and y+ every 500.
