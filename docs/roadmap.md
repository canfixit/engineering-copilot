# Roadmap

Nothing on this page is implemented. Work already done is in the
[changelog](../CHANGELOG.md).

## Engineering

1. Mesh and domain independence study.
2. Improve near-wall resolution at the leading edge, or return to a wall-resolved
   mesh with a layer that relaxes in the wake.
3. Comparison with experimental data at a matching Reynolds number.
4. More angles of attack and speeds, each with its own acceptance record.

## Application

1. Reviewing proposals and plans in the [workbench](workbench.md), which so far only shows and
   compares recorded runs. Charts and fields of two runs together.
2. AI-assisted translation of plain-language requests into validated case
   parameters. Human approval stays mandatory before any solver run.

## Later

- Authentication and more than one user.
- Unattended execution. It needs authentication first, and a
  [decision of its own](adr/0001-controlled-solver-execution.md#not-decided-unattended-execution).
- GPU acceleration, once the CPU workflow is validated.
- Broader geometry and CAD input.
- Production deployment.
