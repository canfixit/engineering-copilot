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

## Plausibility

- Lift at 0° is zero to within 1e-9, as symmetry requires.
- Thin aerofoil theory gives Cl = 2πα = 0.548 at 5°. The computed 0.527 is 3.8%
  lower. The theory ignores thickness and viscosity, so this is only a preliminary
  consistency check.
