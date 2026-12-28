# M12 study analysis

Offline checks and diagnostics for the proposed [sensitivity protocol](../../docs/m12-protocol.md).
It starts no solver, writes no evidence and gives no approval. **No study case has been run.**

```sh
scripts/study-analysis.sh archive    # diagnostics of the published baseline
scripts/study-analysis.sh mesh REVISION_DIR MESH_PROVENANCE_SHA256
scripts/study-analysis.sh verify REVISION_DIR FACTOR ANGLE PROVENANCE_SHA256
scripts/study-analysis.sh test [NAME ...]    # all test files, or for example: test stage inputs
```

Hold the shared lock around each: `flock /tmp/engineering-copilot-m11-m13.lock scripts/...`.
Reports go to a new directory under `local-archive/m12-reports/`, outside the study. The current diagnostics are in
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
   If either does not match, it stops there and opens nothing else.
2. The protocol, reference and targets against this code, the template and the protocol document.
   `code_sha256` covers this folder, `src/` and the two scripts that start it.
3. The mesh stage of the same revision, and the parent of both the stage and the revision.
4. Members in protocol order, with distinct runs and one shared M per angle.
5. Each specification against the closed matrix, and each input file against the published
   baseline. Only the declared files may differ, and those must have the exact bytes that
   `inputs.py` renders. A value that is only close is refused. If the protocol also has the case
   at the other angle, both must share one mesh.
6. The mesh audit against both of its `checkMesh` reports. Folder, record and logs must belong to
   one grid. Then every point, cell, internal face and patch edge of the mesh against the design.
   Each cell needs its own front and back face. R and D get that check too, without a design to compare.
7. The history, the fields at all four writes with name, time, dimensions and size, the reference
   values, axes and rows of `coefficient.dat`, y+, pressure loads, moment and continuity, all from
   the raw files, with mirrored fields at 0°. Limits come from `src/`.
8. A run of M with exactly the published inputs against the limits in `validation.release`.
9. The stored tables and plots, which must be the ones this code makes, with their full sources.

It writes `result.json`, or `rejection.json` if there is no readable series.

These are always reasons to withhold, whatever else is right: no source of execution trust, no
reviewed tool that assembles a study, no limit for the field change from 1500 to 2000, and no
frozen mesh files for C, F and H. R, D and B are refused outright, because the protocol leaves their
design open.

## Check a mesh stage

`mesh` checks what `study-mesh.sh audit` wrote: the seal, the chain, the records, the dictionary and
the geometry of each grid. The verdict and image in each audit must be those of the summary and the
stage. The digest is that of `meshes/provenance.json`.

| Status | Meaning |
|---|---|
| `consistent` | Records, logs, dictionary and mesh agree with the closed design |
| `open` | The same without the regenerated dictionary and geometry. Only front and back faces are checked. R and D have no reviewed counts |
| `rejected` | Something does not agree. The command fails |

**None of these is an approval.** The design review stays pending.

## Files and records

[Amendment 1 of ADR 0004](../../docs/adr/0004-study-isolation.md#amendment-1--28-december-2026) lists
all paths, fields, sources and digests.

## Limits

- `blockMesh` does not run here, so the exact bytes of a changed polyMesh are not generated again. Only
  points, cells and faces are compared. The order of the corners of a face, and so which way it points,
  is left to `checkMesh`.
- The wall y+ of each write must have the minimum, maximum and average that `yPlus.dat` and the log
  report for the airfoil at that time. Other values that keep all three are not noticed.
- The mesh code that made a stage is named by its digest in the report. A reviewer has to compare it.
- The boundary diagnostics of the protocol are not analysed: station pressure and deficit, outlet
  flux, reverse flow and the decay of k and omega.
- The whole of `verify` has only seen synthetic studies, which it must refuse. `mesh` has also read
  real meshes.
- `uncertainty.py` needs more before anything uses it. See the
  [protocol](../../docs/m12-protocol.md#limitations-on-28-december-2026).
- The GCI needs four similar levels, a first height refined with the grid and a reviewed reason for
  each remaining assumption. The planned matrix has three levels and a fixed first height, so it is
  always refused.
