# ADR 0004 — Isolate M12 sensitivity studies

**Proposed, unapproved.** This design grants no execution or integration authority.
The [protocol](../m12-protocol.md) defines the proposed cases and interpretation.
[Amendment 1](#amendment-1--28-december-2026) replaces the paths, the test contract
and parts of the file contract below. Where they differ, the amendment applies.

## Why separate studies?

The existing angle comparison asks what changes when the flow direction changes.
The API checks mesh definitions, mesh hashes and allowed input differences in
`backend/app/domain/comparison.py`. The CLI in `src/validation/assess.py` checks
the five core mesh files byte for byte. A refinement study holds angle fixed and
changes the grid by design. A bypass in either comparator could turn an accidental
mesh change into an apparent aerodynamic effect.

Keep both paths strict, including the non-storing `POST /api/v1/comparisons`.
No ignore flag, expanded case enum, new route, DB write, importer, proxy or
browser calculation. [ADR 0001](0001-controlled-solver-execution.md) and
[ADR 0002](0002-workbench-workflow.md) still apply. The API alone decides and
calculates application comparisons. Any application study requires a further
decision covering immutable joins, eligibility, API arithmetic and access.

## Dependency and ownership boundary

Use a local, offline research workspace. Dependencies point from studies to
read-only project inputs. Production code, build contexts used by execution,
launchers, reviewers and recorders must never depend on study code, test
results or files. No plan, approval, execution or assessment record comes from
these prototypes. No solver, worker, prompt, database or Docker client inside
them. Keep baseline and existing evidence untouched.

| Sole writer | Proposed paths and interface |
|---|---|
| Protocol | This ADR and `docs/m12-protocol.md` define the interchange contract |
| Mesh | `studies/m12/mesh/` including its tests and fixtures, plus `scripts/test-m12.sh` as sole shared harness owner. Emit mesh evidence for closed designs. No solver case preparation |
| Analysis | `studies/m12/analysis/` including its tests and fixtures. Read the contract below, verify evidence, compute diagnostics and withholding reasons. No mesh generation |
| Future execution owner | Separately reviewed launch, template and assessment changes only after human disposition of pending plans. No such changes in these slices |

Use Python namespace packages without shared initialisers. Each slice must test
alone, with labelled synthetic inputs under its own directory. Exchange files,
never import the sibling or depend on its test order. Keep limits in `src/`
authoritative. Read the applicable constants and functions directly. In
particular, `validation.pressure.read_wall`, `with_face_vectors`,
`validation.release.cell_keys` and field sampling assume baseline dimensions.
Check actual dimensions against the spec before using size-independent rules.
Do not patch defaults or accept a self-declared count.

### Shared Docker test contract

Proposed host invocation from repository root (no script supplied by this ADR)

```sh
flock /tmp/engineering-copilot-m11-m13.lock scripts/test-m12.sh mesh
flock /tmp/engineering-copilot-m11-m13.lock scripts/test-m12.sh analysis
```

Exactly one argument, `mesh`, `analysis` or `all` (both serially). Reject missing
suites, zero discovered tests, invalid arguments and failures with nonzero exit.
Print suite, resolved image ID and test counts. Caller takes the lock once.
Use `scripts/common.sh` unchanged, resolve `OPENFOAM_IMAGE` with `image_id` and
use `sandbox` per suite. CPU only, caller UID/GID, offline, read-only root,
no capabilities, no privilege escalation or socket. In addition to read-only
`/app/src` and `/app/cases`, mount only the selected slice at
`/app/studies/m12/<suite>` and `results/baseline` at `/app/results/baseline`,
both read-only. Work in `/app`, set `PYTHONPATH=/app:/app/src` and
`PYTHONDONTWRITEBYTECODE=1`. Use isolated writable tmpfs `/tmp` only.
Discover `test_*.py` with Python unittest under
`/app/studies/m12/<suite>/tests`. No arbitrary command argument. Mesh tests
may run only mesh utilities on generated scratch inputs. Analysis tests use
archived tables and synthetic data. Test output is disposable and never eligible.
Persistent mesh audits need a separate invocation with one fresh writable
output directory and read-only inputs under the same isolation rules.

## Proposed file contract, version 1

All paths below are relative to a **new**, local, untracked
`local-archive/m12/<study_id>/<revision>/`. IDs are canonical lowercase UUIDs,
revision is a positive decimal integer without leading zeros. Use exclusive
creation. Seal each stage before referencing it. Never append to a sealed file
or reuse an attempt directory. Keep incomplete stages and failures. Corrections
use a new revision pointing to the previous provenance digest. Pin final
provenance digest separately in the independent review record. Hashing alone
does not authenticate a run.

Each record is a UTF-8 JSON object with `schema` equal to `m12/<kind>/1` plus
the fields below. Use exact file bytes for SHA-256 (64 lowercase hex digits).
Reject duplicate or unknown keys, unknown versions, nonfinite numbers, coercion,
absolute or escaping paths, links and unexpected files in sealed inventories.
A manifest is a map from relative POSIX path to digest covering every regular
file under its stated payload directory. Order arrays as specified. Keep public
data only. Never store credentials, personal paths or approval phrases.

| Path and kind | Required fields and meaning |
|---|---|
| `protocol.json` · protocol | `study_id, revision, parent_sha256` (null only for first), `protocol_doc_sha256, method_version, code_sha256, image_id, solver_version, template_sha256, reference_sha256, targets_sha256, series, specs`. Freeze after mesh qualification and before any attempt. `series` is an array of {factor, angle_deg, roles} from the matrix. `specs` maps each case key to its spec digest |
| `inputs/<key>.json` · spec | `role, angle_deg, mesh, physics, numerics, axes, expected_inputs`. Key is role followed by integer angle, e.g. M5. Mesh fields below. Physics, numerics and axes expand the fixed protocol and named delta. `expected_inputs` is the full generated case manifest, frozen after mesh review |
| `meshes/<grid>/quality.json` · quality | `grid, mesh, image_id, commands, exits, mesh_manifest, metrics, reasons, passed`. Grid is C, M, F, H, R or D. Manifest covers sibling `payload/` with dictionary, polyMesh including sets, tool versions and full logs. Commands and exit codes in matching arrays |
| `members.json` · members | `protocol_sha256, factor, angle_deg, members` for one series. Each ordered member has `role, spec_sha256, run_id, assessment_id, evidence_sha256, assessment_sha256`. Store this file under `series/<factor>/<angle_deg>/` |
| `runs/<run_id>/evidence.json` · evidence | `run_id, protocol_sha256, spec_sha256, quality_sha256, origin, execution, plan_sha256, authorisation_id, code_sha256, image_id, solver_version, commands, exits, input_manifest, raw_manifest`. Inventories cover sibling `inputs/` and `raw/`. Reference independently verifiable execution evidence, never manufacture authority from these fields |
| `assessments/<assessment_id>/assessment.json` · assessment | `assessment_id, run_id, evidence_sha256, method_version, numerical_convergence, physical_validation, reasons, derived_manifest`. Inventory covers sibling `derived/` including histories, fields, wall table, force and moment checks and plots |
| Beside members, `result.json` · result | `members_sha256, status, reasons, quantities, physical_validation`. Status per protocol, reasons as strings, quantities keyed by observable with ordered values, signed differences, units and diagnostics. Empty quantities on withholding |
| `provenance.json` · provenance | `study_id, revision, protocol_sha256, created_utc, producer_sha256, commands, files, origins`. Files inventory covers the revision except this file. Origins map each derived path to its source paths and digests. Record exact tool versions and image identities with commands |

Freeze these companion records and nested objects with the protocol.

* `reference.json` (reference) contains `template_manifest, physics, numerics`
  for M. Physics is
  `{section,chord_m,span_m,area_m2,speed_m_s,rho_kg_m3,nu_m2_s,re,intensity,scale_m,k_m2_s2,omega_s_inv,outlet}`.
  Use section `naca0012`, fractional intensity and outlet `baseline` or
  `return`. Numerics is `{solver,iterations,write_interval,settings_sha256}`.
  Pin common schemes and relaxation by the inventory of `system/fvSchemes`
  and `system/fvSolution`. In specs use the same keys after applying the
  row delta. Axes are `{U_m_s,dragDir,liftDir,centre_m,pitch_axis}`, each
  an XYZ triple, with pitch on the reported axis.
* `targets.json` (targets) contains `intended_use, rules_sha256, budgets`.
  Pin the reviewed decision rules by digest. Map each observable in scope to
  `{unit,angles_deg,absolute_budget,screen_limit}`. Missing approved budgets
  prevent freezing. Result quantities use the same names and
  `{unit,status,values,differences,diagnostics}` with numeric arrays ordered
  by member and successive member minus predecessor. Diagnostics are strings.
* Commands are arrays of argument vectors, exits are integer arrays, reasons
  are arrays of strings, passed is boolean. Use UTC timestamps ending in Z.
  Method and solver versions are exact strings. Image IDs include `sha256:`.

Pin code and template by hashing sorted path/digest inventories using
`simulation.launch.tree_sha256` format, keeping study code separate from
launch identity. Freeze a complete field and unit dictionary for any new
observable or extension before accepting it. No user-supplied commands or
OpenFOAM fragments in specs.

The mesh object is
`{grid,surface,wake,radial,cells,wall_faces,radius_m,aft_m,first_m,wake_step_m,arc_shape}`.
Design counts are positive integers, dimensions positive SI numbers.
Use grid M for B, I and L. Metrics are
`{cells,wall_faces,min_volume_m3,max_aspect,min_determinant,max_nonorth_deg,max_skew,failed_checks,high_aspect_cells,low_determinant_cells}`.
Only failed audits may use null for unavailable metrics. Report reasons and
retain available payloads even on early failure. A mesh-only audit can stand
alone before any case spec exists. Never fabricate run IDs or fill missing
observations to complete a schema.

### Verification and failure semantics

1. Check the pinned protocol and exact ordered role list for one angle. Use
   distinct run and assessment IDs within each series. Reuse the same pinned M
   across controls at that angle. Never resolve “latest”. Reject cross-study,
   stale method, digest, image, reference, origin or identity mismatches.
2. Rehash all linked bytes on every read and independently regenerate expected
   inputs from the closed design. Verify semantic differences down to keys and
   generated values even inside allowed files. Changes outside the matrix fail.
   Match the mesh payload to the case. Require identical mesh bytes for all
   non-mesh controls. Recheck eligibility from raw evidence and assessment.
3. Only independently verified genuine solver evidence may use origin
   `executed`, execution `COMPLETED`, convergence `converged`. Require all three
   for every role and keep physical status `not_validated`. The isolated
   prototypes have no execution trust source. Archive diagnostics, synthetic
   fixtures, stubs, partial or unverifiable runs cannot yield eligible series.
   Keep fixtures separate, marked `synthetic` or `stub`, never `executed`.
4. On any missing or invalid member withhold the entire series with reasons,
   no paired values, deltas, extrapolation or GCI. If a members file cannot be
   formed, retain a rejection report only. Test changed bytes, drift inside an
   allowed file, missing rows, reversed axes, duplicates, wrong order, unknown
   versions, forged origin, nonfinite fields and failed convergence. Test
   mathematical routines separately with labelled analytic sequences.

Before any future implementation that influences launch or its record, stop
for Haibin. Even adding files beneath `src`, `cases` or `backend/app` changes
`BOUND` in `src/simulation/launch.py`. Resolve outstanding plans first, bind
every new influencing file and study identity, preserve invalidation and test
recovery and single use with stubs. A changed case requires its own reviewed
baseline and provenance. No new path to execution is implied by this layout.

## Amendment 1 · 28 December 2026

**Also proposed and unapproved.** It brings this decision in line with the code in
`studies/` after an independent review. It changes no case, limit or comparison rule,
approves no mesh or run, and adds no path to execution. The text above is kept as it was.

### Paths and commands

`studies/mesh/` and `studies/analysis/` replace `studies/m12/mesh/` and
`studies/m12/analysis/`. Two scripts replace `scripts/test-m12.sh`, which was never
written. There is no `all`. Ownership and the ban on importing the sibling stay.

| Command | Writes |
|---|---|
| `scripts/study-mesh.sh test [NAME ...]` | Nothing that is kept |
| `scripts/study-mesh.sh audit <study_id> <revision> [C\|M\|F\|H\|R\|D ...]` | A new `local-archive/m12/<study_id>/<revision>/meshes/` |
| `scripts/study-mesh.sh close <study_id> <revision>` | `provenance.json` of an interrupted mesh stage |
| `scripts/study-analysis.sh test [NAME ...]` | Nothing that is kept |
| `scripts/study-analysis.sh archive` | A new `local-archive/m12-reports/archive-*/` |
| `scripts/study-analysis.sh mesh <revision directory> <sha256>` | A new `local-archive/m12-reports/mesh-*/` |
| `scripts/study-analysis.sh verify <revision directory> <factor> <angle> <sha256>` | A new `local-archive/m12-reports/verify-*/` |

Run each under `flock /tmp/engineering-copilot-m11-m13.lock`, one at a time. The scripts do
not take the lock. Inside one call the mesh suite gives each test file a container, all at
once, and the analysis suite runs four files at a time in one container. Both fail on a failed
file, on a file without tests and on an unknown name. Neither suite is in CI yet.

Containers follow the isolation rules above. Besides `src/` and `cases/` they mount, read-only:

| Suite | Mounted under `/app` |
|---|---|
| Mesh | `studies/mesh`, `results/baseline`, `docs/m12-protocol.md`, `scripts/common.sh`, `scripts/study-mesh.sh` |
| Analysis | `studies/analysis`, `results/baseline`, `docs/m12-protocol.md`, `scripts/common.sh`, `scripts/study-analysis.sh` |

### Mesh stage

`meshes/` is a stage with its own seal. It can exist before any protocol or case. Besides
`<grid>/quality.json` it has these records, each with `schema` equal to `m12/<kind>/1`.

| Path below `meshes/` and kind | Fields |
|---|---|
| `<grid>/payload/geometry.json` · mesh-geometry | `grid, changed_from_M, geometry, checkMesh_flags, flagged_cells, shared_with_M, baseline_identical`. Null where not found out |
| `summary.json` · mesh-summary | `study_id, revision, scope, grids, series, design_review, physical_validation`. A grid has `passed, reasons, quality_sha256`, a series `roles, status, reasons, size_ratios`. `mesh_passed` is about meshes only |
| `costs.json` · mesh-costs | `study_id, revision, measured, workers, elapsed_s, grids`. Meshing only |
| `provenance.json` · mesh-provenance | `study_id, revision, status, parent_sha256, created_utc, image_id, code_sha256, tool_versions, protocol_doc_sha256, baseline_manifest_sha256, commands, files`. Written last. `files` covers the rest of `meshes/` |

A finished audit runs `dpkg-query`, then `foamDictionary`, `blockMesh` and `checkMesh`, then
those three again. `commands` lists all seven in this order. Their logs are
`payload/logs/{versions,foamDictionary,blockMesh,checkMesh}.log` and the last three again with
the prefix `repeat-`. If the two generations differ, the second is kept in `payload/repeat/`
and the grid is rejected. A tool that cannot start has exit code 127.

`status` is `complete` only if every requested grid has a quality record. If the process of one
grid dies, the others go on and the stage ends as `incomplete`. If the whole audit dies there is
no `provenance.json`. `close` then seals the remains as `incomplete` without changing them, and
the next revision can name that record. An incomplete stage serves no series.

### Two chains and one join

* **Mesh stages.** `parent_sha256` of `meshes/provenance.json` is the digest of
  `meshes/provenance.json` in the previous revision.
* **Study revisions.** `parent_sha256` of `protocol.json` is the digest of the previous
  revision's final `provenance.json`. If that revision never had one, it is the digest of its
  `meshes/provenance.json`.
* **Join.** A study uses the mesh stage of its own revision. Its inventory, study, revision,
  image, solver version, protocol document and baseline must match, its status must be
  `complete`, and `summary.json` must list the digest of every `quality.json`. The final
  `provenance.json` covers the stage like any other file.

A reviewer keeps the digest of each sealed record outside the archive and passes it to `mesh`
or `verify`. No tool assembles a final revision yet, so `producer_sha256` identifies nothing
known and is a reason to withhold.

### Identities and sources

* `code_sha256` in `protocol.json` covers `studies/analysis/*.py`, `src/**/*.py`,
  `scripts/common.sh` and `scripts/study-analysis.sh`. In a mesh stage it covers the same for
  `studies/mesh/`, plus `cases/`. In `evidence.json` it is the launch identity. `template_sha256`
  covers the case template.
* The folder, `grid`, `mesh.grid` and `geometry.json` must name one grid. Logs are read only from
  the payload whose inventory was checked.
* `origins` names exactly the derived files, each with its complete sources:

| Derived file | Sources |
|---|---|
| `history.csv` | `raw/exit.json`, `raw/simpleFoam.log` |
| `wall.csv` | `raw/simpleFoam.log`, final `p` and `yPlus`, the five polyMesh lists of the run |
| `convergence.svg`, `surface.svg` | `history.csv`, `wall.csv` |
| `result.json` | The `members.json` beside it |

* `raw/` holds `exit.json`, `simpleFoam.log`, `aoa<angle>/<time>/{U,p,k,omega,nut,yPlus}` at 500,
  1000, 1500 and 2000, and `aoa<angle>/postProcessing/` with `coefficients/0/coefficient.dat` and
  `wallResolution/0/yPlus.dat`. `derived/` holds the four files above. Force and moment checks are
  repeated from `raw/` and have no file.

### Regeneration

The analysis has its own generator and imports nothing from `studies/mesh/`. For M, C, F and H
it renders `system/blockMeshDict` again and requires the same bytes. A perturbed k or omega is
written with 12 significant digits, the write precision of the case, and nothing else is
accepted. The literals of M have this form already.

It does not run `blockMesh`, so it cannot produce the bytes of `constant/polyMesh/`. It compares
every point (within 1 nm), cell, internal face and patch edge with the design instead. The files of
M must equal the published baseline. Those of C, F and H stay a reason to withhold until a design
review freezes them. R, D and B stay open and are not regenerated.

### Reports

Reports go outside the sealed study and never into its inventory. A sealed `result.json` beside
`members.json` is optional and can only be a withheld one.

| Report | When |
|---|---|
| `result.json` · result | `members.json` could be read |
| `rejection.json` · rejection | It could not. Fields `study_id, revision, factor, angle_deg, provenance_sha256, status, reasons, physical_validation`. The digest is the one the reviewer gave |
| `mesh-check.json` · mesh-check | After `mesh`. Fields `study_id, revision, provenance_sha256, producer_sha256, reasons, grids, design_review, physical_validation`. A grid is `consistent`, `open` or `rejected` |

If the pin or the inventory does not match, no other file is read. Within a run, a payload that does
not match its own manifest is not parsed. Damaged content gives a reason and never an exception
without a report. A `consistent` grid is one whose records and geometry agree. It is not approved.

### Tests with a forged origin

Fixtures are marked `synthetic`. A few tests write `executed` into a temporary fixture to show that
the claim is refused. Such a record exists only in the memory-backed `/tmp` of a test container.

### Still open

Execution trust, an assembler, the design review of every changed mesh, budgets, a limit for the
field change from 1500 to 2000, and CI. The [protocol](../m12-protocol.md#limitations-on-28-december-2026)
lists the engineering limits.
