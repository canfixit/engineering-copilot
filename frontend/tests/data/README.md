# Recorded API responses

`recorded.json` holds answers of the real API, from a temporary installation that was deleted
afterwards. Tests use it so that they check what the API really sends. The workbench
itself contains none of it.

| Runs | What they are |
|---|---|
| `v0.1.0/aoa0`, `aoa5`, `aoa0-failed` | The archived results of this repository |
| Projects `converged`, `unconverged`, `failed` | **Synthetic.** Written by the stub in `tests/fixtures/stub-worker`. No flow was computed. |

`comparisons.json` holds the answers to `POST /api/v1/comparisons` from the same temporary
installation, by the two run IDs, reference first. The one marked `evidence-removed` was asked for
after the wall data of the synthetic run had been deleted there.

`executed.json` holds answers about the two runs that the real solver made for the
[v0.3.0 release](../../../docs/release-verification-v0.3.0.md), read from the installation that has
them on 27 December 2026. They are the runs `0385b9c6-ed25-456c-9913-fc71b8a28693` at 0° and
`12dac6e5-7d01-4fab-9265-194be9e7381c` at 5°. Nothing in it is synthetic or edited, but tests that
use it check the workbench, and not those runs.

`history-0.csv` and `history-5.csv` have every row of the files of the same name in
`results/baseline/data/`, because a history with missing iterations is refused. `wall-0.csv` and
`wall-5.csv` have rows copied unchanged from the files there: the first 20 faces of each surface
followed by every tenth.
