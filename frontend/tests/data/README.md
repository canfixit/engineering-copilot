# Recorded API responses

`recorded.json` holds answers of the real API, from a temporary installation that was deleted
afterwards. Tests use it so that they check what the API really sends. The workbench
itself contains none of it. It has one answer on each line, as `comparisons.json` has, because this repository has a
size limit.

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

`workflow.json` holds a review workflow with the real API, recorded on 27 December 2026 at commit
`067a84c` in another temporary installation that was deleted afterwards. `answers` has the reads after
its last step, and `mutations` every POST by name: the path, what was sent, the status, the answer and
whether it was a replay. The project, cases and requests in it were made up for the recording. Reads
of the execution were made before it was cancelled, so they show it as `PREPARING`. It was never
prepared, and no worker or solver ran. `withWorkflow`, `answered` and `bodyOf` in `tests/api.ts` serve it.

`tests/csv.ts` reads the histories from `results/baseline/data/` itself, because a history with
missing iterations is refused and a second copy would be large. `wall-0.csv` and `wall-5.csv` have
rows copied unchanged from the files there: the first 20 faces of each surface followed by every tenth.

`executions.json` holds attempts to run one approved configuration, recorded on 27 December 2026 at commit
`097cb6a` in a temporary installation that was deleted afterwards. `states` has the execution and its events after
each step, `plans` the plans by execution, `mutations` the requests, and `answers` the lists. The
image had the stub of `tests/fixtures/stub-worker`, so every plan says `synthetic`. `scripts/worker.sh prepare` made
the meshes and plans. **Nothing was launched and no approval was typed.** `claimed`, `launching`,
`revalidationFailed` and `notTyped` come from the database steps of `app.worker`, called without the launcher: for
`revalidationFailed` an input file had been changed, and for `notTyped` the step was told that the launcher had
ended without an approval. `preparationFailed` failed because its directory already existed.

What follows a typed approval is made up in `ended` in `tests/attempts.ts`, from the attempt that was `launching`
and the synthetic runs of `recorded.json`.

`copilot.json` is **made up by hand** and holds nothing of the API. It is the frozen evaluation set of the offline
assistant, by the groups of [ADR 0003](../../../docs/adr/0003-advisory-copilot.md#offline-acceptance-gates): what a
person or a provider writes, and the only outcome that counts as correct. It was committed before the grammar that it
evaluates. Correct a wrong label in a commit of its own, with the reason, and never to make a result pass.
`quotes` are the exact source texts, `forged` is a well-formed reply that a provider had no right to give, and
`replace` edits `fault_valid_reply`.

The group `evidence` of `copilot.json` was committed before the projections that it evaluates. Its records are those of
`comparisons.json` and `recorded.json`, by the names in `tests/api.ts`, with the edits in `set`. For a compared pair it has
the reference, the other value, the difference, and the ratio or the note. `withheld` has the categories of the API's
reasons in their order, `checks` the failed checks by position, and `facts` values by their path in the records. `lacks`
names what must not be said. **A case without any of these is one where nothing may be said**, except why.

`copilot.rows.json` has every row that the assistant has to say about the records as they are, in order: the label, the value, the
unit, the path and the role of the run in a pair. A script that never ran the assistant made it, from the recorded answers of the API
and a table of labels written by hand. The labels of `copilot.json` then say what an edit changes (`cl`, `cd`, `facts`) or takes away
(`lacks`). Correct a row by hand and with the reason, and never by copying what the assistant says.
