# Roadmap

Nothing on this page is implemented.

## Engineering

1. Rerun both cases in the current image and confirm the baseline coefficients.
2. Mesh and domain independence study.
3. Improve near-wall resolution at the leading edge, or return to a wall-resolved
   mesh with a layer that relaxes in the wake.
4. Comparison with experimental data at a matching Reynolds number.
5. More angles of attack and speeds, each with its own acceptance record.

## Application

1. FastAPI service over the existing prepare, approve, run and assess steps.
2. React interface for reviewing proposals, residuals, forces and fields.
3. AI-assisted translation of plain-language requests into validated case
   parameters. Human approval stays mandatory before any solver run.

## Later

- Continuous integration for the test suite.
- GPU acceleration, once the CPU workflow is validated.
- Broader geometry and CAD input.
- Production deployment.
