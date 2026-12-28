# M12 independent mesh audit · 29 December 2026 (Sydney)

**Recommend accepting this new mesh record for design review only.** All 18 cases remain
pending. `NO_TRUST` withholds every series, physical validation stays `not_validated`, and
the application's identical-mesh rule stands. No solver, execution approval or design freeze.

## Custody

The original study `6f0c1c52-6a0e-4c39-8f55-0d1f4d1e2b10` remains missing, including
revisions 3 and 4 and their parents. This independent revision starts a new chain.
The persistent checkout on `feature/engineering-workbench` holds only the new audit
at this ignored path, created exclusively and compared byte for byte with the source.

```text
local-archive/m12/f66c1477-88c7-4a7a-b102-0146583bd8b3/1/meshes/
```

The corrected integration checkout supplied the scripts and inputs. The persistent
checkout supplied storage. The stage was sealed at 2026-12-28T19:55:55Z with status
`complete`, a null parent and no final study.
The Git IDs identify the reviewed source. The remaining values are SHA-256 digests.
Use the provenance digest as the external pin.

```text
commit          772c2972b2dbcca3493691c5ae0e633b4d3b93f5
tree            ae91df6a2f1b62df90773ff4c7e074534163748f
image           1f2ac4d0a376d385bc827fbaf15447bb2ca6e90d29f4b880ec3efa11491be0a1
mesh code       b0aee1ebc9162df5eae4557f8a43cd25b2aa850324b2a5cb94e94675459ce584
provenance.json ff4cfc8e5a48ea8610f1cf75bd474b7f496bd7a5e750c2260086dca140e06a62
summary.json    a9b7b01397afaa4a260f4b04e6180236c6195413210dcd109ddb6b1c24bd0f59
mesh-check.json 9aeb9fcb0a879cba254fabd7cf267352b764c27ce25be298064132f9554d4547
costs.json      b271cecd2b9b5edecaf2d48d1c698ecb5207ee7a20b0f6dd570f8ac1b36c5093
```

Rehashed the mesh code per [the producer](../../studies/mesh/audit.py), protocol and
baseline manifest against provenance. On persistent storage, all 105 inventory entries,
six quality hashes in the summary and 97 payload entries matched. All 106 files including
provenance are mode 0444 and total 119,849,524 bytes. Each grid's `constant/` and `system/`
digest matched [its regression pin](../../studies/mesh/tests/test_audit.py). M matched
both baseline manifests. None of these matches recovers an original.

## Measurements

The audit took 79.236 s with four workers. Peak reported tool RSS was 431,768 KiB.
All six image IDs matched. All 42 commands exited zero. Logs show OpenFOAM and
libopenfoam 1912.200626-1+b1, scale 1, matching blockMesh counts and two Mesh OK
reports per grid. OpenFOAM warned about falling back to the physical working directory
and selecting `constant`. Each repeat produced identical mesh files.

| Grid | Cells | Wall faces | Min volume (m³) | Min determinant | Max aspect | Max skew | Max non-orthogonality (°) |
|---|---:|---:|---:|---:|---:|---:|---:|
| C | 45360 | 240 | 2.6164e-7 | 0.0010764 | 31.634 | 1.0411 | 43.826 |
| M | 80640 | 320 | 1.4807e-7 | 0.0019018 | 23.861 | 1.0406 | 44.894 |
| F | 152460 | 440 | 7.9026e-8 | 0.0015511 | 27.703 | 1.0402 | 46.175 |
| H | 80640 | 320 | 1.1789e-7 | 0.0019018 | 23.861 | 1.0406 | 48.593 |
| R | 92160 | 320 | 1.4807e-7 | 0.0019018 | 23.861 | 1.0398 | 44.894 |
| D | 84672 | 320 | 1.4807e-7 | 0.0021384 | 23.889 | 1.0406 | 44.894 |

C has little determinant margin above 0.001. F and R flagged 30 and 14 points on short
edges. H shares 18,816 cells with M from x = 2 m downstream. R and D preserve all 80,640
M cells by region hash. R's appended growth reaches 1.1255. D's join ratios span
1.03475–1.04097 along x and 1.03439–1.04097 by length, with up to 0.1771° turn.
First-cell centroid distances span 0.472–0.602 mm on H and 0.590–0.753 mm elsewhere.
Panel deviations use 15 samples per panel. Fixed wall height and unequal wake jumps
limit C/M/F to sensitivity. No GCI, wall adequacy, convergence or validation follows.
See the [open engineering questions](../m12-protocol.md#limitations-on-28-december-2026).

## Independent recheck

Each invocation used `flock /tmp/engineering-copilot-m11-m13.lock`. The first sandboxed
image lookup exited 1 before creating output. The audit then ran with Docker access.
PIN is the provenance digest.
UUID names the study above and REV is the persistent directory containing `meshes/`.

| Script under `scripts/` | Exit | Result |
|---|---:|---|
| `study-mesh.sh audit UUID 1 C M F H R D` | 0 | Six mesh passes, M processed first |
| `study-analysis.sh test` | 0 | 123 tests |
| `study-mesh.sh test` | 0 | 39 tests |
| `study-analysis.sh mesh REV PIN` | 0 | C/M/F/H consistent, R/D counts open |
| `test.sh` | 0 | 122 tests |

The detached `mesh-check.json` stayed outside the audit in the temporary worktree.
The reader confirmed both sets of metrics. All persistent hashes remained unchanged.
R and D lack independent dictionary and full geometry regeneration.

The M12 diff from `c64f395` through `84cb2431` is unchanged here. The regression
suites cover H borrowing M's log, altered grading and near-equal omega, malformed
fields, truncated axes and coefficient history, baseline regression on archived tables,
oversized CSV, deep JSON, interrupted workers, separate parent chains, incomplete origins
and tapered centroids. [ADR 0004 Amendment 1](../adr/0004-study-isolation.md#amendment-1--28-december-2026)
documents the shipped commands. It remains proposed and both study suites lack CI.

The following static checks in `studies/analysis/` assume updated hashes in each
example. I left the audit intact.

* `meshes.py:108–122` projects faces into two dimensions. Duplicating the back face
  in place of the front face of one C cell leaves all projected checks unchanged.
* `runs.py:69–71,91–99,144–149` ignores trailing text after a velocity triple,
  the patch label in yPlus.dat and repeated y+ wall lists. Reconcile intermediate
  wall values with the named patch and time.
* `stage.py:66–88` checks summary digests but can miss a contradictory pass flag
  or quality image in detached mode. The fresh records agree on both.
