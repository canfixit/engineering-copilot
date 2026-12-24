# Changelog

## 0.1.0, Reproducible CFD Engineering Baseline (24 December 2026)

First archived version of the engineering foundation.

- Pinned Docker environments for OpenFOAM v1912 and ParaView 5.11.
- NACA 0012 geometry, and the original and revised C-grid generators.
- Case template with corrected farfield pressure condition, for 0° and 5°.
- SHA-256 input manifests, typed approval and evidence capture for solver runs.
- Convergence assessment, independent pressure integration, Cp and y+ analysis.
- Pressure moment check, with the v1912 pitch-axis convention documented.
- ParaView views of mesh, pressure, speed and near-wall velocity vectors.
- 72 deterministic tests, and continuous integration that never runs the real solver.
- Comparison of new solver runs with the published baseline.
- Curated baseline results with provenance, and examples of a failed run, a
  successful run and a run left awaiting approval.
- Licences: Apache-2.0 for code, CC BY 4.0 for documentation and results,
  GPL-3.0-or-later for the OpenFOAM dictionaries.

The code was consolidated from earlier working scripts. Regenerated inputs and
meshes, and the reassessed results, match the original evidence byte for byte. Both
cases were then solved again from a fresh clone and reproduced the baseline exactly.
See the [release verification](docs/release-verification-v0.1.0.md).
