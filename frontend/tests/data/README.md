# Recorded API responses

`recorded.json` holds answers of the real API, from a temporary installation that was deleted
afterwards. Tests use it so that they check what the API really sends. The workbench
itself contains none of it.

| Runs | What they are |
|---|---|
| `v0.1.0/aoa0`, `aoa5`, `aoa0-failed` | The archived results of this repository |
| Projects `converged`, `unconverged`, `failed` | **Synthetic.** Written by the stub in `tests/fixtures/stub-worker`. No flow was computed. |
