# M12 · NACA 0012 sensitivity protocol and approval matrix

**Proposal only. No case is approved.** The question is how much the observed
forces and suction peak change under specified perturbations at each angle.
Current evidence supports numerical reproduction on one mesh. Grid independence,
wall accuracy and physical validation remain open. See the
[isolation decision and file contract](adr/0004-study-isolation.md), and
[what the current code and evidence cannot show](#limitations-on-28-december-2026).

## Decisions required before work advances

| Gate | Decision and evidence | If missing |
|---|---|---|
| Scope | Haibin selects intended use, observables, absolute error budgets, sensitivity limits, pilot resources, attendance and whether wall resolution or transition is essential | Diagnostics only. No accuracy decision |
| Design | Independent engineering review freezes factors, series order, versions, targets, sampling and missingness rules before seeing new results | Keep proposals provisional |
| Mesh | Review each unique mesh audit below, including failures and overlap checks. Freeze exact counts, input hashes and changed keys | Exclude that design and withhold affected series |
| Implementation | Before any change affecting plans, Haibin resolves pending authorisations. Require separately reviewed launch architecture, complete binding, actual parameter display, provenance and stub tests | No launch path from studies |
| Each case key | Human reviews case, diff from M at that angle, costs, command, versions and hashes. Record configuration approval and separate exact single-attempt execution authorisation, then human terminal decision via the hash-bound prompt | Stop. No collective consent, automatic phrase, unattended worker or pre-authorised retry |
| Evidence | Reconcile uncertain outcomes before any further decision. Preserve failures. Any retry needs a new ID, plan and authorisation. Independent reviewer checks all evidence, applicability and uncertainty before claims | Withhold or report limitations |

A protocol decision never authorises a case. The matrix is a review queue, not
execution input. All rows, including fresh M, are on hold. There is no approval
request in this document.

## Fixed reference

Use the [methodology](engineering-methodology.md), `src/geometry/naca0012.py`,
`src/simulation/parameters.py` and `cases/naca0012/template/` as sources.
Record these SI conditions for every case, with only the row delta allowed.

* Stationary corrected sharp trailing edge NACA 0012, chord and span 1 m,
  area 1 m². One empty spanwise layer. U = 30 m/s, density 1.225 kg/m³,
  ν = 1.5×10⁻⁵ m²/s, Re = 2×10⁶. Dynamic pressure 551.25 Pa,
  kinematic reference 450 m²/s². Incompressible, no prescribed Mach number.
* For α = 0° or 5°, drag along (cos α, sin α, 0), lift along
  (−sin α, cos α, 0). U vector is speed times drag direction. Verify the
  coefficient header. About (0.25, 0, 0) m, reported v1912 CmPitch is
  positive nose up about −Z, despite the template's +Z entry. Independent
  +Z pressure moment is positive nose down. Project before checking.
* Packaged OpenFOAM v1912, same pinned image and package, serial steady
  simpleFoam, SIMPLE, fully turbulent k-ω SST, unchanged schemes (including
  first-order turbulence convection), relaxation, cold start and 2,000
  iterations. Preserve every 500th field write and every force iteration.
* No slip, zero normal pressure gradient on wall, kqRWallFunction,
  omegaWallFunction and nutkWallFunction. Freestream U, k and ω,
  freestreamPressure with zero reference, calculated outer nut.
  Outlet p fixed zero and U, k, ω zeroGradient. Empty front/back.
  Intensity I = 0.1%, scale L = 0.01 m, k = 0.00135 m²/s² and
  ω = 6.7082039325 s⁻¹. No transition model, trip or roughness change.

## Matrix of independent decisions

Each key in the two angle columns is **one separate attempt**. At each angle
freeze series `grid` in order [C,M,F], then each optional factor in its own
[M,other] series. M is a fresh run at each angle, shared within that angle.
The archive lacks full raw evidence. Use it for regression and diagnostic tests
only. Stage M first, then C and F, then decide whether to fund controls.
Execution order does not change member order.

| Factor | 0° | 5° | Sole change from same-angle M | Nominal cells per case |
|---|---|---|---|---:|
| grid | M0 | M5 | Fresh revised reference, 160 surface / 200 wake / 112 radial | 80,640 |
| grid | C0 | C5 | 120 / 150 / 84, spacing law below | 45,360 |
| grid | F0 | F5 | 220 / 275 / 154, same law | 152,460 |
| height | H0 | H5 | First wall interval 1.5 → 1.2 mm with wake blend | 80,640 |
| radius | R0 | R5 | Upstream and side radius 20c → 40c only | Pending outer layer count |
| downstream | D0 | D5 | Outlet distance aft of trailing edge 30c → 60c only | Pending strip count |
| return | B0 | B5 | Outlet return treatment for U, k and ω only | 80,640 |
| intensity | I0 | I5 | I → 0.2% at fixed L | 80,640 |
| scale | L0 | L5 | L → 0.02 m at fixed I | 80,640 |

For M require byte identity against both angle entries of
`results/baseline/provenance/input-manifest.json` at the respective angles,
including sets and proposal. Across angles for the same design verify identical
mesh and restrict differences to flow direction and axes in `0/U`,
`system/controlDict` and `proposal.json`. Study results never compute angle
deltas. At fixed angle keep proposal and control dictionary unchanged. Only
mesh rows C, F, H, R, D may change `system/blockMeshDict` and generated
`constant/polyMesh/`. For B, I and L require the complete M mesh manifest.
No blanket file exceptions. Verify exact expected rendered values.

### Grid and wall spacing

In `src/meshing/cgrid.py` terms, s and w are intervals **per side**, r is
radial layers. N = 2(s+w)r. Use cosine surface spacing, mirrored C topology,
arc shape 0.32, radius 20 m and outlet x/c = 31. Keep the revised wake map
(55% geometric distance, 45% uniform distance on the outer edge). First
streamwise wake step is 0.0004 × 200/w m. Fit geometric growth to the same
30 m span. First full radial interval at inner x in metres is
`0.0015 + 0.0016 max(0,x−1)` m. Recompute radial expansion per edge with
the revised rule. H subtracts 0.0003 m times `1−3t²+2t³` where
`t = clamp(x−1,0,1)`. This restores M by x/c = 2. Record the resulting
growth changes. H probes wall placement under the same wall functions.

Nominal planar ratios hC/hM = 4/3 and hM/hF = 11/8 follow from square roots
of cell count ratios. Ignore the empty dimension. These non-nested grids keep
nominal first height fixed. End spacings under cosine clustering shrink faster
than the average. Record actual leading and trailing edge lengths, wake steps,
normal first-centre projections, growth distributions and deviation of straight
panels from the analytic section. **This sequence screens sensitivity only.**

### Domain and boundary controls

* R and D append matched layers or wake strips separately. Preserve M cells
  through the old interface. Hash sorted overlap cell corner coordinates and
  compare spacings, orientation and grading at the join. Changing global
  radius or wake length in the existing generator redistributes inner points.
  Reject that confounding. Freeze extension geometry, join tolerances, counts
  and hashes after mesh design review, before a run. Compare pressure and
  velocity deficit at common stations (proposed x/c = 2, 5, 10), outer
  disturbance, signed outlet flux, reverse-flow fraction, continuity and
  incident k and ω at x/c = −1 for decay with fetch. Significant effects
  require another extent, combined domain and renewed refinement review.
* B changes only `boundaryField.outlet` in `0/U`, `0/k` and `0/omega` to
  inletOutlet with inletValue and initial value equal to the corresponding
  freestream. Keep the pressure datum. Verify v1912 compatibility, flux
  switching and well-posedness first. Without reverse flow the control is
  inactive and inconclusive. Farfield formulation stays fixed. A different
  farfield condition would need its own same-grid series.
* I and L set `k = 1.5 (U I)²` and `ω = √k / (0.09^0.25 L)` with fractional I.
  In the affected `0/k` and `0/omega` update internalField, farfield
  freestreamValue and value, and wall initial value consistently. Preserve
  types and unchanged entries bytewise. Expected (k, ω) in SI are about
  (0.0054, 13.4164) and (0.00135, 3.3541) respectively. Pin rendering
  precision before hashing. The analysis code proposes 12 significant digits,
  the write precision of the case: 0.0054 with 13.416407865, and 3.35410196625.
  Neither perturbation tests transition.

### Separate research questions outside the matrix

A wall-resolved SST family needs v1912 low-Re wall treatment review for k,
ω and nut, boundary-layer profiles with multiple cells through the layer,
smooth growth and separate wake relaxation. Estimate first full height from
2ν/uτ (20 µm for assumed friction velocity 1.5 m/s). Propose actual y+ ≤ 1
through the resolved region including the peak, mapping every violation.
Refine first height, surface, normal, trailing edge and wake together on at
least three similar levels at both angles. Requalify each. A comparison across
wall treatments mixes model and grid effects.

A transition control needs separate validated model inputs and a qualified
grid common to fully turbulent and transition cases. Freeze turbulence decay,
roughness, trip location and treatment on each side, match external conditions
and measure transition location and drag contributions. Keep natural and
forced transition distinct. No such pair is specified or priced here.
The [experiment register](m12-experiments.md) identifies a Re 2 million
tripped force candidate in TM 4074 Table IX. Mach, trip equivalence, angular
interpolation and uncertainty remain unresolved. No matched peak validation.

## Acceptance before interpretation

1. **Mesh only.** Require zero exits for blockMesh and
   `checkMesh -allTopology -allGeometry`, Mesh OK, zero failed checks, no
   high-aspect or low-determinant cells, positive volumes and complete finite
   quality metrics per ADR. Inspect all flags and retain sets. Verify counts,
   connectivity, outward normals, closed sharp edge and mirrored geometry.
   For the base topology require wall 2s, farfield 2(s+w), outlet 2r and
   empty 2N faces with the expected patch types. Parse all generated
   dictionaries. Repeat generation to check deterministic hashes. Keep the
   failed 49,152-cell uniform 10 µm original as a negative test. If a level
   fails, preserve its audit and redesign the family in a new revision.
2. **Execution and history.** Keep command, image, versions, input bytes,
   exit, full logs, coefficient files, mesh, fields and histories even on
   failure where available. Apply `src/validation/convergence.py` unchanged
   (`read_run`, `parse_history`, `assess`). Require clean zero exit, End, no
   fatal error, 2,000 consecutive finite iterations, larger of two pressure
   corrections and strict final 100 residual maxima and Cl/Cd range limits
   from `LIMITS`. Keep the rejected 50-iteration demonstration. Never tune a
   threshold after observing a failure.
3. **Independent checks.** Require complete face and owner mappings, finite
   fields, matching final log and field y+ statistics, integrated pressure
   Cl and Cd and signed pressure moment agreement per `validation.pressure`
   and `validation.moment`. Apply the single-run moment gate, verify axes,
   continuity and mirrored 0° p and U using `validation.release` criteria
   with actual sizes. Apply identical-input regression only to fresh M.
   Always present residual and force histories with pressure or velocity
   fields. Report total, pressure and viscous loads separately. Independent
   pressure integration leaves viscous drag unverified.
4. **Series.** Apply ADR verification to every member first. Any failure
   gives `withheld` with reasons and no comparison numbers. Missing coverage,
   inactive controls or unresolved sampling give `inconclusive` for the
   affected inference. No passing series can change `not_validated`.

### Local diagnostics

Read native final faces from actual polyMesh with owner pressure for the
zeroGradient wall. Export `wall.csv` as
`angle,side,face,xc,y,Cp,yPlus,ds,dx,dy`, one unique face per row,
side upper or lower, sorted by side then increasing xc. Use SI lengths,
xc = x/c, Cp = (p−p∞)/450, and endpoint increments from nose to tail on
each side. Verify 2s rows against mesh geometry. For each side give y+
min, median, max, arc-weighted 5th/50th/95th percentiles, counts, contiguous
x/c intervals and arc fractions below 30, 30 through 300 and above 300.
These bands are diagnostics. Locate stagnation and inspect first-centre
distance and available shear alongside extended low-y+ regions.

At 5° retain the native upper Cp minimum, face, neighbour bracket, x/c,
y+ and the profile over 0–0.06c. Archived regression anchor
`results/baseline/data/wall-5.csv` face 160657 gives −1.75588 at
x/c 0.008697 with y+ 3.365. A patch mean can hide this. Withhold wall
adequacy there even if force changes are small. Check mirrored Cp at 0°.
Compare profiles by side on M face centres within common support using
bracketed linear interpolation. Report support and arc-weighted RMS
difference using M panel lengths. Never extrapolate or replace native peaks.
For the leading 6% and separately for y+ below 30, integrate signed pressure
contributions using native dx,dy as in `validation.pressure.coefficients`
before rotation. Clip crossing panels by length at the fixed band edge.

## Decision rules and uncertainty

Proposed absolute screens need Haibin's use-case budget **before** results.
Use final iteration values. Report signed M−C and F−M and each control minus
M at fixed angle. For refinement require shrinking adjacent magnitudes.
Proposed caps on absolute F−M and control effects are 0.005 Cl and 0.0002 Cd
at each angle, plus 0.05 upper Cp minimum and 0.002 peak x/c at 5°. Require
absolute Cl ≤ 0.00001 at 0°. A wider peak bracket, tied or unbracketed
minimum prevents a location pass. Use absolute units near zero. Component,
moment, profile and wall accuracy budgets are open.

Classify an attributable exceedance as `sensitive`, an adequately resolved
pass as `within_screen`, otherwise `inconclusive`. Record per quantity and
use the most conservative series outcome (withheld first, then sensitive,
inconclusive, within_screen). Limit claims to the observed perturbations.
Check last-window range, drift between successive 100-step means and field
changes at 1500 versus 2000. Before estimating order require applicable
iteration indicators ≤10% of both effect magnitude and budget. Flat differences
at the noise floor leave order unresolved. Insufficient stationarity calls
for a new reviewed iteration and sampling plan for the entire series.

**No Grid Convergence Index (GCI) for this fixed-height matrix.** For a future
systematic, geometrically similar family on a fixed domain, use
h = √(planar area/N) and check directional ratios too. Require consistent
wall regime, negligible other sensitivities, stationary observables, monotone
nonzero differences and independent evidence of the asymptotic range
(e.g. stable order with another level). For each quantity solve for a
plausible positive p using unequal ratios.

```text
(C−M)/(M−F) = (hC^p−hM^p)/(hM^p−hF^p)
r = hM/hF
extrapolate = F + (F−M)/(r^p−1)
absolute fine GCI = 1.25 abs(F−M)/(r^p−1)
```

Justify the method and proposed safety factor before use. A three-point fit
cannot verify itself. Withhold estimates on oscillation, cancellation,
ill-conditioning, changing regime or unresolved moving peaks. Give observed
ranges for eligible cases only. Track iterative, spatial, domain, boundary,
input, model and experimental uncertainty separately, including correlations.
An observed spread alone supplies no physical error bound.

## Resource envelope

Use [historical serial times](release-verification-v0.3.0.md) of 616 + 731 s
and [about 70 MB per run](release-verification-v0.1.0.md) as planning proxies.
Assume linear cell scaling at 2,000 iterations, one serial core, identical
output cadence. Pair weights relative to M are 0.5625, 1 and 1.890625 for
C, M and F. H, B, I and L each cost one M pair. Provisionally price R and D
at 1.25 each, pending actual counts.

| Cumulative scope | Attempts | Solver core-hours | Raw MB |
|---|---:|---:|---:|
| Fresh M pair | 2 | 0.37 | 140 |
| C, M, F | 6 | 1.29 | 483 |
| All rows | 18 | 3.72 | 1,393 |

At 786 s per M case plus 2× contingency, reserve about 9 solver core-hours
for all rows and roughly 10 GB working space outside Git, plus images and
backup. No memory guarantee. Measure CPU, elapsed time, peak RAM and retained
bytes on M and F before expansion. Stop for resource review if limits are
threatened. Estimates exclude preparation, mesh audits, review and attendance,
plots, failures, retries, further extents, resolved grids, transition and
experimental work. No paid compute assumed.

## Limitations on 28 December 2026

An independent review found preparatory work only. This section records what is missing.
It changes no case, limit or decision rule above.

* **Eligibility.** All 18 cases are pending. The archive has one solved grid and lacks raw
  fields. No offline check can show that a solver ran, so `verify` withholds every series
  whatever its records claim. Scope, budgets, resources, pending plans and a source of
  execution trust come first. Each case still needs its own approval and typed decision.
* **Custody of the mesh audits.** The first audit of six grids was in an untracked folder and
  no copy was found. The [reported results](../studies/mesh/README.md#result) can be repeated
  with `scripts/study-mesh.sh audit`, but a repeat is a new audit and not the lost one. The
  hashes in `studies/mesh/tests/test_audit.py` detect changes. They freeze and approve nothing.
* **Design review.** Pending for every grid. Points to weigh: the small determinant margin of C,
  the short edges that `checkMesh` notes on F and R, the overlap with M, the join of D including
  its direction, and the growth of the outer layers of R.
* **Suction peak.** At 5° the archived M peak lies between faces at x/c 0.00697 and 0.01061. That
  bracket, 0.00364, is wider than the proposed 0.002 limit, so this grid cannot pass the
  location screen. y+ is 3.36 there against a patch mean of 49.3, so wall adequacy is withheld.
  No F peak has been measured. H changes the spacing under the same wall functions and cannot
  settle this. The observable, sampling or limit needs review before new results exist.
* **Refinement.** C, M and F keep one first height, and their end spacings and wake jumps do not
  scale alike. They can show sensitivity. They cannot give an order, a Grid Convergence Index, an
  error bound or grid independence.
* **`studies/analysis/uncertainty.py`.** Used on labelled synthetic numbers only and connected to
  nothing. Before any other use it needs an absolute budget, noise limits against both the change
  and the budget, cited reviews instead of any non-empty text (today even `False` is accepted),
  and one rule for flat changes at the noise floor.
* **R, D and B.** 128 radial layers for R and 218 wake intervals for D are proposals of the mesh
  code. Its first wake step for D follows from the 200 inner intervals. Counts, join tolerances
  and hashes must be frozen here and in the analysis code. The v1912 return outlet is not
  reviewed, and B needs reverse flow to mean anything. No code yet computes the station pressure
  and deficit, outer disturbance, outlet flux, reverse-flow fraction or incident k and ω.
* **Field change.** Each field write must differ from the one before. The size of the change from
  1500 to 2000 has no reviewed limit, so it is not judged.
* **Experiments.** No comparison has been made. A run that is not eligible is **withheld**, which
  applies to every run today. With eligible runs the best source would still be **inconclusive**,
  because Mach number, trip, transition, turbulence, angle, edge, tunnel corrections and full
  uncertainty are unresolved. Tables from [TM 4074](m12-experiments.md#tm-4074) were read once
  and not transcribed again independently. Reuse of the
  [Glasgow data](m12-experiments.md#glasgow) under CC BY 4.0 needs attribution, a licence link
  and a note of changes.
