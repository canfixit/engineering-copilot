# M12 study analysis

Offline checks and diagnostics for the proposed [sensitivity protocol](../../docs/m12-protocol.md).
It starts no solver, writes no evidence and gives no approval. **No study case has been run.**

```sh
scripts/study-analysis.sh archive    # diagnostics of the published baseline
scripts/study-analysis.sh verify REVISION_DIR FACTOR ANGLE PROVENANCE_SHA256
flock /tmp/engineering-copilot-m11-m13.lock scripts/study-analysis.sh test
```

Reports go to a new directory under `local-archive/m12-reports/`. The current diagnostics are in
[archive-report.md](archive-report.md).

## What it can conclude

| Question | Answer today |
|---|---|
| Did the archived runs converge numerically? | Yes, by the criteria in `src/` |
| Can they be reproduced? | Recorded in the [release verification](../../docs/release-verification-v0.3.0.md), not repeated here |
| Do mesh, domain or inflow choices matter? | Pending. Every series is withheld |
| Is the answer physically right? | Not validated |

`verify` **always withholds**. Digests show that bytes did not change, not that a solver ran, and
nothing here can check an execution record. Accepting a series needs a source of trust and a new
decision record. Until then `verify` lists every other defect it finds, and `uncertainty.classify`
is only used on labelled synthetic numbers.

## What `verify` checks

1. `provenance.json` against a digest that the reviewer keeps outside the study, then every file.
2. The protocol, reference and targets against this code, the template and the protocol document.
3. Members in protocol order, with distinct runs and one shared M per angle.
4. Each specification against the closed matrix, and each input file against the published
   baseline. Only the declared files may differ, and inside `0/U`, `0/k` and `0/omega` only the
   declared values.
5. The mesh audit against its own `checkMesh` report, and the real mesh against its stated size.
6. Convergence, fields, forces, moment, axes and continuity again from the raw files, with
   mirrored fields at 0°. Limits come from `src/`.

R, D and B are refused outright, because the protocol leaves their design open.

## File names fixed here

The [contract](../../docs/adr/0004-study-isolation.md) leaves these open.

| Below | Names |
|---|---|
| `meshes/<grid>/payload/` | `system/blockMeshDict`, `constant/polyMesh/`, `logs/checkMesh.log` |
| `runs/<run_id>/raw/` | `exit.json`, `simpleFoam.log`, `aoa<angle>/<time>/`, `aoa<angle>/postProcessing/` |
| `assessments/<id>/derived/` | `history.csv`, `wall.csv`, `convergence.svg`, `surface.svg` |

`protocol.json` pins the analysis code in `code_sha256`. In `evidence.json` the same key is the
launch identity of `simulation.launch`, which must agree between the runs of a series.

## Limits

- The dictionary of a changed mesh is matched to its audit, not generated again. Counts, patches,
  section, extents, first heights and first wake step are read from the mesh itself.
- Grading, overlap with M and the other boundary diagnostics of the protocol are not analysed.
- The GCI needs four similar levels, a first height refined with the grid and a reviewed reason for
  each remaining assumption. The planned matrix has three levels and a fixed first height, so it is
  always refused.
