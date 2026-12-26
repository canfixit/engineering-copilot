# Verification and validation

*Verification* asks whether the equations were solved correctly. *Validation* asks
whether they describe reality. This project has partial verification and no
validation.

| Question | Status |
|---|---|
| Are the inputs those that were reviewed? | Checked, SHA-256 manifest |
| Is the mesh acceptable to `checkMesh`? | Checked |
| Did the iterations converge? | Checked, criteria below |
| Are reported pressure forces consistent with the field? | Checked, within 1e-5 |
| Are reported pressure moments consistent, sign included? | Checked, within 1e-5 |
| Do new solver runs reproduce the baseline? | Checked, exact match on the same computer, from the [command line](release-verification-v0.1.0.md) and through the [application](release-verification-v0.3.0.md) |
| Does the answer depend on the mesh or domain size? | **Not tested** |
| Does the answer agree with experiment? | **Not tested** |

## Convergence

Criteria were fixed before the runs. Over the final 100 consecutive iterations:

| | Limit | 0° | 5° |
|---|---:|---:|---:|
| Largest p residual | 1e-4 | 3.93e-8 | 5.39e-9 |
| Largest Ux residual | 1e-5 | 1.15e-10 | 1.04e-10 |
| Largest Uy residual | 1e-5 | 1.82e-10 | 1.10e-10 |
| Largest k residual | 1e-5 | 9.06e-11 | 1.00e-10 |
| Largest omega residual | 1e-5 | 8.55e-11 | 9.78e-11 |
| Peak-to-peak Cl | 1e-3 | 1.35e-10 | 5.29e-9 |
| Peak-to-peak Cd | 1e-4 | 6.07e-12 | 3.51e-10 |

Residuals are OpenFOAM's initial residuals. For pressure, the larger of the two
corrector solves is used. "Criteria met from iteration 563" (0°) and 715 (5°) means
every 100-iteration window ending at or after that iteration passes.

## When a comparison is withheld

- The solver did not run, exited with an error or logged a fatal error.
- An iteration, residual or coefficient is missing, negative where it cannot be, or
  not finite.
- Fewer than 2,000 iterations are present.
- Any limit above is exceeded.
- The two cases do not share the same mesh.
- Wall y+ or the integrated pressure force disagrees with the solver's report.

The reason is written to `withheld.json`. As a standing demonstration, each
assessment also applies the criteria to the first 50 iterations and confirms that
this short history is rejected.

## Independent pressure integration

A separate reader takes the raw mesh and pressure field, sums pressure over the 320
wall faces and rotates the result into lift and drag.

| | OpenFOAM, pressure part | Independent |
|---|---:|---:|
| Cl, 0° | 6.03682e-10 | 6.03722e-10 |
| Cd, 0° | 0.00187168 | 0.00187168 |
| Cl, 5° | 0.52779851 | 0.52779851 |
| Cd, 5° | 0.00488149 | 0.00488149 |

This confirms the axes, reference values and face orientation. It uses the same
pressure field, so it says nothing about whether that field is right. The viscous
force is not checked independently.

## Pitching moment convention

Two sign conventions apply to the same physical moment. With x downstream and y up:

| Name used here | Axis | Positive means | 5° pressure part |
|---|---|---|---:|
| `Cm_z`, mathematical | +Z, out of the page | Anticlockwise, nose down | −0.003347278729675 |
| `CmPitch`, OpenFOAM and aerodynamic | −Z | Clockwise, nose up | +0.00334727872967 |

The magnitudes agree to 5e-15. Neither value is wrong and neither has been altered.

**Why OpenFOAM uses −Z.** In v1912, `forceCoeffs::read` calls
`setCoordinateSystem(dict, "liftDir", "dragDir")`, giving e3 = lift, e1 = drag and
e2 = e3 × e1. `CmPitch` is the moment component along e2. For lift +Y and drag +X,
e2 = Y × X = −Z. The source never reads `pitchAxis` from the case. It only writes
e2 under that name in the header of `coefficient.dat`, which states (0 0 −1) for
both runs. This was checked in the source of the installed Debian package,
1912.200626-1.

**In this project.** `validation.moment` integrates about +Z, reads the axis from
OpenFOAM's own header, and compares the two on that axis. Results are written to a
separate `moment.json` that names the axis next to each value. A mismatch is flagged
there and does not affect the lift and drag criteria. OpenFOAM's total for 5°,
0.0033712, also contains a viscous part of 0.0000240 that is not checked independently.

When comparing with other data, check the reference point and the sign first. The
sign of `CmPitch` follows from `liftDir` and `dragDir`, so changing either can flip it.

## Plausibility

- Lift at 0° is zero to within 1e-9, as symmetry requires.
- Thin aerofoil theory gives Cl = 2πα = 0.548 at 5°. The computed 0.527 is 3.8%
  lower. The theory ignores thickness and viscosity, so this is only a preliminary
  consistency check.
