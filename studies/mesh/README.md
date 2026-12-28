# M12 mesh audits

Mesh-only preparation for the [sensitivity protocol](../../docs/m12-protocol.md), in the record
layout of [ADR 0004](../../docs/adr/0004-study-isolation.md#amendment-1--28-december-2026). It generates six closed designs with
`blockMesh`, checks them with `checkMesh` and keeps the evidence. **No case is prepared, approved
or run here.** The output has no fields, flow settings or case manifest, so it cannot be launched.
Nothing in the application or in `src/` depends on this folder, and no execution plan binds it.

```sh
flock /tmp/engineering-copilot-m11-m13.lock scripts/study-mesh.sh test
flock /tmp/engineering-copilot-m11-m13.lock scripts/study-mesh.sh audit <study uuid> <revision>
flock /tmp/engineering-copilot-m11-m13.lock scripts/study-mesh.sh close <study uuid> <revision>
```

Add grid names after the revision to audit fewer. M is always included, as the reference.
`local-archive/m12/<study>/<revision>` must not exist. A later revision records the hash of the
provenance before it. A rejected mesh keeps its evidence, withholds its series and gives a nonzero
exit. `local-archive/` is not in Git, so keep a copy of an audit that a review depends on, and
keep the SHA-256 of its `meshes/provenance.json` somewhere else.

`test` takes file names, such as `test designs wrapper`. Without names it runs them all.

## When an audit does not finish

| What happened | What is left |
|---|---|
| A tool cannot start or fails | Its log and exit code. The grid is rejected |
| Two generations differ | Both, the second in `payload/repeat/`. The grid is rejected |
| The process of one grid dies | The other grids, and what that grid had written. It has no `quality.json`. The stage is sealed as `incomplete` |
| The whole audit is interrupted | Whatever was written, without `provenance.json`. Run `close` once its container has ended. That seals it as `incomplete` and changes nothing |

An incomplete stage serves no series, not even with the grids that passed. The next revision
starts again and names it as its parent.

## Designs

| Grid | Only change from M | Surface / wake / radial | Cells |
|---|---|---|---:|
| M | None. Byte for byte the mesh of both solved baseline cases | 160 / 200 / 112 | 80,640 |
| C, F | Counts, and the first wake step scaled by 200/wake | 120 / 150 / 84, 220 / 275 / 154 | 45,360, 152,460 |
| H | First wall interval 1.5 → 1.2 mm, fading to none at x = 2 m | as M | 80,640 |
| R | 16 layers appended from 20 m to 40 m | 160 / 200 / 128 | 92,160 |
| D | 18 strips appended from x = 31 m to 61 m | 160 / 218 / 112 | 84,672 |

The counts of R and D are proposals of this folder. The protocol left them open. Each radial line
of R goes straight on for its own length again, so upstream and side distances double. The first
appended interval is the last old one times the growth of that line. D goes on in the same way
along the wake, and its first wall interval follows the protocol's law beyond x = 31 m. Both keep
all 80,640 cells of M with identical coordinates. H keeps the 18,816 cells from x = 2 m on.

## What is checked

A mesh passes only if every tool exits with zero, `checkMesh -allTopology -allGeometry` reports
Mesh OK with every metric finite, and no cell is flagged for aspect ratio or determinant. Those
limits are `checkMesh`'s own, read by `src/meshing/quality.py`. `measure.py` then recovers the
C-grid from the cell connectivity and requires the declared counts, patches, domain, chord,
closed edges, outward boundary faces, two equal sides, wall points on the section of
`src/geometry/naca0012.py` and every point within 1 nm of the design. Appended blocks must join
with a growth between 1 and 1.1, for D taken along x. A second generation must give identical files. M must match
`results/baseline/provenance/input-manifest.json` at both angles.

| Record under `meshes/` | Content |
|---|---|
| `<grid>/quality.json` | The `quality` record of ADR 0004 |
| `<grid>/payload/` | Dictionary, polyMesh with sets, all seven logs, and `geometry.json` with measured spacing, growth, changed factors and shared cells |
| `summary.json` | Accepted and rejected grids, and which series they could serve |
| `costs.json` | Time, memory and size of these audits. Never an estimate, and nothing about a solver |
| `provenance.json` | Code, image, tools, protocol and baseline hashes, and the digest of every other file |

`geometry.json` and the last three are the mesh stage records of the ADR amendment. `commands` lists
the first generation and then the repeated one. Logs carry times, so their hashes differ between
audits. Those of the mesh files do not, and `tests/test_audit.py` pins them. The pins detect a change. They
freeze and approve nothing.

`scripts/study-analysis.sh mesh` reads a sealed stage again with code that shares nothing with this
folder but `src/`. See [the analysis guide](../analysis/README.md#check-a-mesh-stage).

## Result

The first audit of these grids is lost: its folder was not tracked and no copy was found. The
numbers below were reported from it, except the distances, which a repeat on 28 December 2026
gave. The repeat has the pinned mesh files, but it is not the lost evidence.

All six meshes pass. That qualifies them for the design review in the protocol and for nothing
else. It says nothing about convergence, grid independence or wall accuracy.

| Grid | Max aspect ratio | Min determinant | Max non-orthogonality | Radial growth at wall | Last wall panel | First wake step / last panel |
|---|---:|---:|---:|---:|---:|---:|
| C | 31.63 | 0.001076 | 43.83° | 1.0878 | 0.1731 mm | 3.08 |
| M | 23.86 | 0.001902 | 44.89° | 1.0618 | 0.0973 mm | 4.11 |
| F | 27.70 | 0.001551 | 46.17° | 1.0420 | 0.0515 mm | 5.65 |
| H | 23.86 | 0.001902 | 48.59° | 1.0643 | 0.0973 mm | 4.11 |
| R | 23.86 | 0.001902 | 44.89° | 1.0618 | 0.0973 mm | 4.11 |
| D | 23.89 | 0.002138 | 44.89° | 1.0618 | 0.0973 mm | 4.11 |

What a reviewer should weigh:

- C has little margin. `checkMesh` flags a determinant below 0.001. The most stretched cells of C
  and M are on the wake centreline at the outlet, those of F on the wall at the trailing edge.
- C, M and F are not geometrically similar. The last wall panel shrinks by 1.78 and 1.89 while the
  mean cell size shrinks by 1.33 and 1.375, and the first wall interval stays the same. This
  screens sensitivity. It does not support an order of accuracy or a Grid Convergence Index.
- The first interval follows a radial line that is slanted against the wall. The centroid of the
  first cell is between 0.590 and 0.753 mm from its straight wall panel for C, M, F, R and D, and
  between 0.472 and 0.602 mm for H. Earlier ranges, up to 0.750 and 0.599 mm, used the mean of the
  four corners, which is not the cell centre of a tapered cell.
- Nominal first heights hold for a line of 20 m. Wall lines have that length. Wake lines are slanted
  and up to 21.66 m long, so their real first intervals are up to 8.3% larger. `geometry.json`
  gives the measured intervals and the line lengths.
- The distance between a straight panel and the section is the largest of 15 sampled points in each
  panel. The true maximum can only be larger.
- F and R have edges that `checkMesh` calls too small (30 and 14 points), because it compares them
  with the size of the domain. It does not fail them for that. `geometry.json` keeps the message.
- Appended layers of R grow by 1.001 to 1.126 and strips of D by 1.035 on the wake line and 1.087
  at the farfield. The join of D has a ratio of 1.035 to 1.041 along x and 1.034 to 1.041 as a real
  length, and turns by up to 0.18°. Haibin or an independent reviewer has yet to accept these
  extensions.

## Measured cost

One audit of all six grids on 28 December 2026 took 50 s and 120 MB, on four cores of an
Intel i7-8550U that other work shared. After M, up to four grids run at the same time, so times are
higher than for one grid alone. **These are costs of meshing, not of a solver run.** The solver
estimates in the protocol are still unmeasured.

| Grid | `blockMesh` and `checkMesh`, CPU s | Whole audit, s | Peak memory of a tool, MiB | Mesh files, MB |
|---|---:|---:|---:|---:|
| C | 3.7 | 6 | 166 | 9.6 |
| M | 4.9 | 9 | 249 | 17.7 |
| F | 15.8 | 38 | 422 | 34.4 |
| H | 8.7 | 25 | 249 | 17.7 |
| R | 10.2 | 30 | 281 | 20.4 |
| D | 9.0 | 28 | 259 | 18.6 |
