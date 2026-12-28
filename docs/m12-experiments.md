# M12 · Experimental applicability and validation procedure

Sources read on 28 December 2026. **Physical validation status: not validated.** This
page compares no computed result with any measurement. It records which published
NACA 0012 measurements could support a comparison, what does not match, and the
procedure a comparison would have to follow. It approves no run.

## Outcome

| Quantity, at Re = 2 million | Best source found | Usable now? |
|---|---|---|
| Cl and Cd, tripped, bracketing 5° and at 0° | [TM 4074](#tm-4074), Table IX | Candidate. No complete uncertainty |
| Cl and Cd, free transition | [TM 4074](#tm-4074), Table I | No. The model here is fully turbulent |
| Cp, bracketing 0° and 5° | [Glasgow archive](#glasgow), three runs | Shape only. Free transition, no wall correction stated |
| Minimum Cp at 5° | None | No. The nearest taps do not resolve it |
| Skin friction | None | No |

Measurements at Re = 2 million do exist, which earlier project notes had not
established. No source matches every condition, and none gives a complete uncertainty at
each point. A comparison today would therefore end as **inconclusive**, whatever the
numbers. The mesh and domain study is also still missing, so there is no numerical
uncertainty either.

## The case to be matched

From [the methodology](engineering-methodology.md) and `src/simulation/parameters.py`.

| Condition | Value here |
|---|---|
| Section | NACA 0012 extended to a sharp trailing edge, rescaled to unit chord, 11.894% thick |
| Reynolds number | 2,000,000 |
| Mach number | None. The solver is incompressible. 30 m/s would be M ≈ 0.088 if the speed of sound were 340 m/s |
| Angles | 0° and 5° only. Other angles are rejected |
| Boundary layer | k-omega SST, turbulent from the leading edge, no trip and no transition model |
| Freestream turbulence | 0.1% intensity, 0.01 m length scale, assumed |
| Walls | None. Farfield at 20 chords |
| Moment | Quarter chord. `CmPitch` positive nose up |

## Sources close to Re = 2 million

Page numbers are those printed in the report. PDF pages are given where they differ.
"Not stated" means not found in the parts read, which are listed under
[access record](#access-record).

### TM 4074

C. L. Ladson, *Effects of Independent Variation of Mach and Reynolds Numbers on the
Low-Speed Aerodynamic Characteristics of the NACA 0012 Airfoil Section*, NASA TM 4074,
1988. [NTRS record](https://ntrs.nasa.gov/citations/19880019495),
[PDF](https://ntrs.nasa.gov/api/citations/19880019495/downloads/19880019495.pdf).
PDF page = printed page + 2.

| Item | Reported | Page |
|---|---|---|
| Tunnel | Langley Low-Turbulence Pressure Tunnel, closed, 36 × 90 in | 1–2 |
| Model | Aluminium, chord 23.66 in, span 36 in, ordinates within 0.0002c of design | 2–3 |
| Lift and moment | Integrated surface pressures, moment about 0.25c | 1 |
| Drag | Wake rake about one chord behind the trailing edge | 1–2 |
| Turbulence | **Unknown** at the time, with "many indications" that it had risen | 2 |
| Wall correction | Applied, about 2% of the coefficients | 3 |
| Repeatability at 0° | Cd within 0.0002, normal force within 0.004, Cm within 0.0002, for points within 0.01° | 2 |
| Pressure gauges | 0.25% of reading over most of the range | 2 |

Series at R = 2.00 × 10⁶ and M = 0.15:

| Table | Page | Transition | Angles around 0° | Angles around 5° | Cd at 0.00° |
|---|---:|---|---|---|---:|
| I | 6 | Free | 0.00 | 4.25, 6.05 | 0.0062 |
| VII | 16 | No. 60 grit wrapped round the leading edge to 0.05c | −0.03, 0.00 | 4.14, 5.98 | 0.0110 |
| IX | 19 | No. 80 grit strips at 0.05c on both sides | 0.00, 0.02 | 4.01, 6.11 | 0.0099 |

The last column is quoted to show one thing. At the same Reynolds and Mach number, the
transition treatment moves zero-lift drag by up to 0.0048, about 24 times the stated
repeatability. The choice of series decides the outcome of a drag comparison, so it has
to be made and justified before any comparison.

Points to settle before use:

- **No 5° point.** Every series needs interpolation, or runs at the tabulated angles.
  Those runs need a new reviewed template.
- **Pressures are not tabulated.** The report gives integrated coefficients only.
- **Label conflict.** Table IX is headed "No. 80-W", but page 3 and Table X say "No. 80",
  and page 3 describes the wraparound only for No. 60. Maximum lift in Table IX is close
  to the free-transition value, unlike Table VII, which fits plain strips. This is an
  inference, not a statement in the report.
- **Text and tables disagree.** Page 4 says wraparound grit adds "about 0.01" to drag.
  Tables VII and IX differ by about 0.001 at 0°.
- **Table I looks rounded** at this Reynolds number, with every coefficient ending in zero.
- **The catalogue abstract is narrower than the report.** NTRS says 3 to 12 million. The
  report says "about 2 to 12" (page 1) and tabulates 2.00.
- **Turbulence accounts differ.** McCroskey lists this test as "very low" turbulence at
  low Mach number. The report's own statement takes precedence.
- **Trailing-edge shape** is not given beyond agreement with design ordinates.

### Glasgow

R. B. Green and M. Giuni, *Dynamic stall database R&D 1570-AM-01: Final Report*, 2013,
published 2017, [DOI 10.5525/gla.researchdata.464](https://doi.org/10.5525/gla.researchdata.464),
[record](https://researchdata.gla.ac.uk/464/). The original test description is
R. A. McD. Galbraith, M. W. Gracey and E. Leitch, G.U. Aero Report 9221, 1992,
[record](https://eprints.gla.ac.uk/262672/). In that scan, printed page 2 is PDF page 10.

| Item | Reported | Where |
|---|---|---|
| Tunnel | Handley-Page, closed return, 1.61 × 2.13 m octagonal section | 9221, p. 2 |
| Model 11, NACA 0012 | Chord 0.55 m, span 1.61 m, within 0.1 mm, half-thickness 0.126% at the trailing edge | 9221, pp. 2, 22 |
| Pressures | 30 transducers at mid-span. Near the nose x/c = 0.00025, 0.0025, 0.01, 0.025 on each side | 2013, p. 28 |
| Static tests | Steps of about 0.5°, a few seconds to settle, mean of 100 samples | 9221, p. 5 |
| Transition | Free. Roughness strips were used only on models 12 to 14 | 2013, p. 9 |
| Dynamic pressure | Falls by about 30% from 0° to 30° in static tests | 9221, p. 8 |
| Turbulence, wall correction, uncertainty | Not stated | |

Static runs near Re = 2 million, read from the headers and angle columns of the files:

| File | Re | M | Angles around 0° | Angles around 5° |
|---|---:|---:|---|---|
| `11000041.dat` | 2,050,000 | 0.161 | −0.18, 0.32 | 4.63, 5.11 |
| `11001751.dat` | 1,973,000 | 0.161 | −0.15, 0.34 | 4.65, 5.12 |
| `11004301.dat` | 1,892,100 | 0.155 | −0.12, 0.38 | 4.66, 5.13 |

Angles are from the increasing half of each sweep.

This is the only pressure data found near both the Reynolds number and the 5° angle. Limits:

- The three runs are repeats of one model in one tunnel. They show repeatability, not
  accuracy.
- The directory is called `CorrectedFiles`. The report describes checking data against
  the old paper reports. It does not mention a wall correction. Ask the authors.
- The working section is 3.9 chords wide and the model fills about 3% of it. These are
  our estimates from the stated dimensions, and suggest that wall effects matter.
- The computed 5° suction peak lies at x/c = 0.0087. The nearest taps are at 0.0025 and
  0.01, so the data can test Cp **at the taps** but not the peak value or its position.
- Drag from integrated pressures leaves out friction. Do not compare it with total Cd.
- Free transition makes any agreement or difference partly a transition effect.

### TN 1945

L. K. Loftin and H. A. Smith, NACA TN 1945, 1949.
[NTRS record](https://ntrs.nasa.gov/citations/19930082618). PDF page = printed page + 2.

R = 2.0 × 10⁶, M no greater than 0.15 (p. 6). Mahogany model, 24 in chord. Lift from a
balance, drag from a wake survey (pp. 5–6). Tested smooth and with "standard roughness",
0.011 in grains over the first 8% of both surfaces (p. 6). Wall effects removed (p. 7). No
numerical uncertainty found. NACA 0012 results are **plots only**, Figure 11 (pp. 51, 53).

McCroskey examined this test and **did not use it**: "low lift values, not symmetrical for
positive and negative angles of attack" (Table 5, p. 1-21). Do not use it as a primary
source. The roughness is also heavy, so it is not a clean model of a turbulent boundary layer.

### TN 3361

C. C. Critzos, H. H. Heyson and R. W. Boswinkle, NACA TN 3361, 1955.
[NTRS record](https://ntrs.nasa.gov/citations/19930084501). PDF page = printed page + 2.

R = 1.8 × 10⁶, M = 0.12, chord 6 in, smooth, and rough at **both** edges (pp. 3–4). Blockage
corrections applied (p. 4). Points are up to 4° apart and plotted only, Figure 3(b), p. 17.

It is the only source here that states accuracy per coefficient at this Reynolds number:
±0.017 in Cl and ±0.006 in Cd (p. 4), and says repeatability suggests better. The Cd figure is
close to the whole minimum drag of the smooth section, about 0.007 (p. 5), so this test
**cannot** decide a drag comparison.

## Sources that do not match

| Source | Why it is excluded |
|---|---|
| [SAND80-2114](https://www.osti.gov/biblio/6548367), Sheldahl and Klimas, 1981 | Has a table for Re = 2 million, but it is **not a measurement** there. Values before and just after stall were calculated with the PROFILE code (p. 11). The highest measured Re is 1.76 million, smooth (p. 10) |
| [TM 100526](https://ntrs.nasa.gov/citations/19880009181), Ladson, Hill and Johnson, 1987 | Tabulated pressures, but M ≥ 0.30, Re ≥ 3 million and no wall correction (summary) |
| [TM 81927](https://ntrs.nasa.gov/citations/19810014503), Harris, 1981 | M ≥ 0.30, Re ≥ 3 million, no wall correction |
| [TR 586](https://ntrs.nasa.gov/citations/19930091662), 1937 | Finite wing of aspect ratio 6 in a turbulent tunnel. Quotes an "effective" Re of 2.64 times the test value |
| [TR 824](https://ntrs.nasa.gov/citations/19930090976), 1945 | Lowest Re is 3 million |
| [CR-195330](https://ntrs.nasa.gov/citations/19940025647), Bragg, 1994 | Semispan wings, not section data |
| [Turbulence Modeling Resource](https://tmbwg.github.io/turbmodels/naca0012_val.html) | Secondary. Force data are for Re = 6 million, and its 3 million pressure data are digitised from a photocopy, upper side only, at 0°, 10° and 15° |

Leads not resolved:

- **R&M 3726**, Gregory and O'Reilly. Listed at Re 1.4 to 3 million, M 0.08 to 0.16, with
  and without trips ([McCroskey](https://ntrs.nasa.gov/citations/19880002254), p. 1-16).
  Possibly the best pressure data. Both Cranfield hosts returned an error, so the report was
  **not read**, and its angles, corrections and terms are unconfirmed.
- **CR-191007**, Bragg, 1993. Clean NACA 0012 baseline near Re = 1.5 million. The scan was
  not studied.

This was a search of accessible public sources, not a complete review. Absence from this
page is not evidence that no better test exists.

### What the tests say about each other

McCroskey compared more than 40 tunnels and concluded that no single experiment was
adequate for validating CFD codes (p. 1-13). For the best group he estimates a precision of
about ±0.0005 per degree in lift slope and ±0.0002 in zero-lift Cd (p. 1-4), and suggests
±0.0005 as the uncertainty of fully turbulent zero-lift Cd (p. 1-9). Use his fits to judge
the scatter between tests. Do not use them as measurements.

## Differences that need a number

Every row is either bounded, or the comparison is inconclusive. Sizes marked *estimate* are
from this page, to show scale. They are **not corrections** and must not be applied.

| Difference | Scale | Treatment |
|---|---|---|
| Transition | 0.0048 in Cd at 0° between TM 4074 series | Choose the series in advance. SST has no laminar run to 0.05c, a strip does |
| Mach number | *Estimate*: 1.1% at M = 0.15 and 1.3% at 0.16, Prandtl–Glauert | Bound it, or run a separate compressible template |
| Trailing edge | *Estimate*: the real section is 0.25% thick at the edge. Its chord is 0.9% shorter than the extended one | State which chord each x/c, Re and coefficient uses. Bound the shape effect |
| Angle | *Estimate*: 0.1° is about 0.011 in Cl | Absolute angle accuracy is not stated in either main source |
| Interpolation to 5° | Unknown | Bracketing points of one attached series only. Never extrapolate or mix series |
| Tunnel walls | About 2% applied in TM 4074. Unknown for Glasgow | Keep the published correction. Bound its error |
| Tunnel turbulence | Unknown in both | Cover with the turbulence sensitivity runs |
| Moment sign | Not defined in TM 4074 | Confirm axis and sign first. See [the convention](verification-and-validation.md#pitching-moment-convention) |
| Friction | No measurement | Total Cd only. No claim about the friction part |

## Reuse terms

| Source | Terms found | Handling here |
|---|---|---|
| NASA and NACA reports on NTRS | Record says public use permitted. [NASA's terms](https://sti.nasa.gov/disclaimers/) say US government works are generally not protected by copyright in the US, but warn about contractor and third-party content | A few facts quoted with a citation. No table or figure copied |
| Glasgow archive, 2017 | CC BY 4.0 on both files | Reuse allowed with attribution. No data copied yet |
| G.U. Aero Report 9221 | Copyright University of Glasgow | Link only |
| SAND80-2114 | Contractor report, no open licence found | Link only |
| Turbulence Modeling Resource | No data licence checked | Link only |
| R&M 3726 | Not seen | Link only, if found |

These are readings of published notices, not legal advice. Adding any data file needs an
entry in `THIRD_PARTY_NOTICES.md`, and room under the repository's 10 MB limit.

## Validation procedure

The equations follow ASME V&V 20 as summarised in
[NIST IR 8298](https://doi.org/10.6028/NIST.IR.8298), pp. 13–15. The ASME standard itself
was not read. The three-way decision in step 8 is this project's proposal.

**1. Fix the claim first.** Write down the quantity, angle, source, table, series, tolerance
*T* and coverage in a reviewed protocol. *T* comes from what the result will be used for,
not from the scatter or the computed value. The archived results and these measurements are
both already public, so the comparison is not blind. Say so in any report.

**2. Check numerical eligibility.** Each run passes the criteria in
`src/validation/convergence.py` unchanged, plus the independent pressure and moment checks.
Stub, incomplete or archived-only evidence is not eligible. A mesh and domain study gives a
numerical uncertainty for the *same* quantity. Low y+ at the suction peak is resolved or
bounded.

**3. Obtain the source again.** Save the citation, link, retrieval time, SHA-256 and terms.
Compare with the [access record](#access-record). A different hash means a new review.

**4. Transcribe twice.** Work from the page image, not OCR or a secondary file. One person
transcribes, another repeats it, and they resolve every difference. This matters: the
Turbulence Modeling Resource file gives Cl = 0.8873 at 8.30° where TM 4074 Table IX prints
0.8872. For plots, digitise twice with separate calibrations and keep the spread as an
uncertainty.

**5. Complete the match table.** Section and trailing edge, chord, Re, M, angle and its
correction, transition on both sides, turbulence, roughness, walls, span, reference values,
axes, and how drag was measured. Mark each as matched, bounded or **unbounded**. One
unbounded item that could reach *T* ends the comparison as inconclusive.

**6. Prepare the values.** Compare at the measured angles if a reviewed template allows it.
Otherwise interpolate the measurements within one series and add the difference between
linear and higher-order interpolation as an uncertainty. For Cp, sample the computed side at
each tap and compare tap by tap. Never rescale Cd or Cp to another Reynolds number.

**7. Calculate.** For each quantity and angle, with *S* computed and *D* measured:

```text
E     = S − D                                  signed, never only a percentage
u_val = sqrt(u_num² + u_input² + u_D²)         only if the three are independent
U     = k · u_val                              state k and the coverage it assumes
```

- `u_num`: iteration, mesh and domain.
- `u_input`: angle, Re, turbulence, geometry and fluid properties used by the run.
- `u_D`: calibration, repeatability, angle setting, wall correction, digitising and
  interpolation.
- Repeatability alone is not `u_D`. Convert a stated range to a standard uncertainty only
  with a written reason.
- Shared errors, such as one angle offset across a sweep, are correlated. Carry them
  together instead of adding squares.
- A known one-sided effect, such as transition, stays a separate bias. Do not hide it in `U`.
- Near zero, for Cl at 0°, use absolute differences.

**8. Decide.** The model error is expected between E − U and E + U.

| Result | Condition | Allowed statement |
|---|---|---|
| Withheld | A run is ineligible, or data are missing | No numbers, and the reason |
| Inconclusive | An uncertainty is missing or unbounded, or neither row below applies | What is missing |
| Within tolerance | \|E\| + U ≤ T | "Agrees with [source, series] within T for [quantity] at [angle, Re]" |
| Outside tolerance | \|E\| − U > T | "Differs from [source, series] by more than T" |

A small E with a large U is inconclusive, not agreement. A failed comparison is kept and
published like a passed one. *T* and the series are not changed afterwards. A new choice is a
new protocol revision.

**9. Limit the claim.** One quantity at one angle says nothing about others. Agreement in Cl
does not support Cd, Cp or the peak. Tests of one source are not independent confirmation of
each other. The project status stays "not validated" until a person has reviewed the record.

**10. Record.** Keep the protocol, source hashes, both transcriptions, match table,
uncertainty budget, run and assessment IDs, code version, result and reviewer in a new
directory. Never add to `results/baseline/` or an existing run.

### Worked check of the decision rule

Invented numbers, to test the arithmetic. They describe no run and no experiment.

| E | U | T | \|E\| + U | \|E\| − U | Result |
|---:|---:|---:|---:|---:|---|
| 0.002 | 0.003 | 0.010 | 0.005 | −0.001 | Within |
| 0.002 | 0.009 | 0.010 | 0.011 | −0.007 | Inconclusive |
| −0.020 | 0.004 | 0.010 | 0.024 | 0.016 | Outside |
| 0.002 | missing | 0.010 | | | Inconclusive |

## Decisions for Haibin

1. **Whether v1 needs an experimental claim.** If not, "not validated" stands and nothing
   below blocks a release.
2. **Tolerance** for each quantity, set from the intended use.
3. **Primary series.** Proposal: TM 4074 Table IX for forces, with Table VII as a sensitivity
   and Table I shown only as the free-transition contrast.
4. **Angles.** Interpolate to 5°, or commission a template at the tabulated angles.
5. **Mach number.** Carry it as an uncertainty, or commission a compressible template.
6. **Questions to authors.** Ask Glasgow about wall corrections, turbulence and uncertainty,
   and obtain R&M 3726 from a library.

Items 4 and 5 would change files bound by execution plans and need separate approval.

## Access record

SHA-256 of the files as downloaded on 28 December 2026. None is stored in the repository.

| File | SHA-256 | Read |
|---|---|---|
| TM 4074 PDF | `8e466706cbdf54b3c778ea2b089c4f52d87686bf7f6b1bd10d224b42c2d06902` | Text. Pages 3, 6, 16 and 19 checked as images |
| TN 1945 PDF | `6498ee72a0600b33506db1ba538bd15d72ef0b1ef1e9d623b506da1e57dfdcbc` | Pages 1–7. Figure 11 as images |
| TN 3361 PDF | `74f9ce656030bdf02394ba5bc396cdd57e6f9e6388485cc70f0c12222e30e6ce` | Text. Pages 4 and 17 as images |
| TM 100019 PDF, McCroskey | `9d392eb460a927dff295dda3d11f2a3042eba3b5a85e6b518be6e231fd5f99ef` | Text. Pages 1-4, 1-16 and 1-21 as images |
| TM 100526 PDF | `c4dfa32f744e6a003bdd4084df11e657fea43c384c9f2693c6f94f1869b1a386` | Description only |
| TM 81927 PDF | `9ace5d185c155f9f762b1633b6cbf35a459f95ab50d70ef9d50eeb13b833b76d` | Description only |
| SAND80-2114 PDF | `af5cb8e9f564121155014b7c88d3b41ef75cd0655bcdc41690cd4f5b6b38bb97` | Pages 9–11, table headings |
| G.U. 9221 PDF | `0eb8842385c9f7e85c10826b87dac726cea4c707a54aac62609ed1c7797de8e9` | Pages 2–8, 22, 185 |
| Glasgow 2013 report PDF | `6f4c89079c7f7e9f02a5966f43a97b979b35ed386f6047d0f7205f0fd3cc07f3` | Pages 1–13, 21, 23, 28 |
| `11000041.dat` | `9fad09da00f254ceb09b13b5dd39fd0db1836feebf531cb148b74e075044a80f` | Header, angles |
| `11001751.dat` | `3db746fffe66a6542a208c2d255ca15556a38f7047171cc79f88666fcb5a4c6b` | Header, angles |
| `11004301.dat` | `9e14f7dfe65abcd97c9a955367cff561fffce8c0ed4e615041fc15a084621551` | Header, angles |
| NIST IR 8298 PDF | `824f64c92c7764b74a2e0797591dd44728a97a6742dea5a0ae4fdbade6df68ec` | Pages 13–15 |

The three `.dat` files were extracted from the archive's index by range request. The whole
131 MB archive was not downloaded or checked. To repeat a check:

```bash
curl -sSL -o tm4074.pdf \
  https://ntrs.nasa.gov/api/citations/19880019495/downloads/19880019495.pdf
sha256sum tm4074.pdf
```
