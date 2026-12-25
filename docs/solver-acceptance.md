# Manual acceptance with the real solver

Automated tests use a stub, so they show that the workflow behaves correctly and not that
OpenFOAM does. This procedure runs the real solver twice through the application. Each run
needs your authorisation and your typed approval. **No script may do this for you.**

Allow about 30 minutes, one free processor core per run and 4 GB of memory.

**Status for v0.3.0: not yet performed.**

## 1. Prepare

Use a clean checkout of the version to accept, with the
[services running](development.md#start) and the baseline imported.

```bash
git status --short          # must print nothing
scripts/build.sh openfoam   # skip if the image exists
scripts/test.sh
```

```bash
api=http://127.0.0.1:8000/api/v1
post() { curl -sS -X POST "$api/$1" -H 'Content-Type: application/json' -d "$2"; }
```

## 2. Request

Create and approve a configuration as in the [API example](api.md#example), in two separate
cases: one at 0° and one at 5°. Two cases are needed because each case has only one approved
configuration at a time. Then, for each:

```bash
post executions '{"proposal_id": "<proposal id>"}'
scripts/worker.sh prepare <execution id>
```

## 3. Review and authorise

```bash
curl -sS $api/executions/<execution id>/plan
```

Check before you authorise:

- `result_origin` is `executed`. If it is `synthetic`, stop. The image is not genuine.
- `configuration` has the angle, speed and Reynolds number you want.
- `image` is the image you built, and `code.modified_files` is 0.
- `mesh.quality` reports 80,640 cells.

```bash
post executions/<execution id>/authorise '{"plan_sha256": "<plan_sha256>"}'
post executions/<execution id>/queue '{}'
```

## 4. Run

From a terminal, one at a time. Read the summary, then type the phrase it asks for.

```bash
scripts/worker.sh run <execution id>
```

## 5. Check

```bash
curl -sS $api/executions/<execution id>
curl -sS $api/executions/<execution id>/events
curl -sS $api/executions/<execution id>/assessment
```

Accept the release only if all of these hold for both runs:

| Check | Expected |
|---|---|
| `status` and `result_origin` | `COMPLETED`, `executed` |
| `numerical_convergence` | `converged` |
| `physical_validation_status` | `not_validated` |
| Cl and Cd at 0° | 0 and 0.0088058, within 1e-5 and 1e-6 |
| Cl and Cd at 5° | 0.5272136 and 0.0116359, within 1e-5 and 1e-6 |

Then compare the two, using their `run_id` values. The status must be `compared`, with a
Cl difference of about 0.527:

```bash
post comparisons '{"reference_run_id": "<0° run id>", "other_run_id": "<5° run id>"}'
```

Finally, confirm that Git reports no change under `results/baseline/`.

If a run fails, keep its directory and look at `status_detail`. Do not edit the evidence. A
retry is a new execution. Agreement with the baseline shows that the workflow reproduces
earlier numbers. It is not physical validation.
