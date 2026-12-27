# Recorded API responses

`recorded.json` holds answers of the real API, from a temporary installation that was deleted
afterwards. Tests use it so that they check what the API really sends. The workbench
itself contains none of it.

| Runs | What they are |
|---|---|
| `v0.1.0/aoa0`, `aoa5`, `aoa0-failed` | The archived results of this repository |
| Projects `converged`, `unconverged`, `failed` | **Synthetic.** Written by the stub in `tests/fixtures/stub-worker`. No flow was computed. |

`history-5.csv` has every row of the file of the same name in `results/baseline/data/`, because a
history with missing iterations is refused. `wall-5.csv` has rows copied unchanged from the file
there: the first 20 faces of each surface followed by every tenth.
