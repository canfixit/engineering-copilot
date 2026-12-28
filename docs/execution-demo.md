# Demonstration with a stub solver

This follows one execution from request to outcome in a few minutes. **No CFD is run.** The
image used here contains a stub that writes made-up numbers, so the application labels the
result `synthetic` and refuses to compare it. Only the mesh is real.

`scripts/test-worker.sh` does the same automatically, and also covers failures, tampering,
interruption and recovery. For a real run, see the
[acceptance procedure](solver-acceptance.md).

## Start

You need Bash, `curl` and the OpenFOAM image from `scripts/build.sh openfoam`. Run everything
in one terminal, from the repository root.

```bash
demo=$(scripts/demo.sh start) && source "${demo:?}/shell"
```

This builds the stub, checks that it is one, and starts an API for it. Each start has a Compose
project, settings, database, image tags and ports of its own, so your records and images, and any
earlier demonstration, are not touched. `demo` is the directory with the settings. If the command
fails, stop here: it has removed what it made.

```bash
api=http://$(docker compose port api 8000)/api/v1
post() { curl -sS -X POST "$api/$1" -H 'Content-Type: application/json' -d "$2"; }
get() { curl -sS "$api/$1"; }
pick() { docker compose exec -T api python -c '
import json, sys
reply = json.load(sys.stdin)
for path in sys.argv[1:]:
    value = reply
    for key in path.split("."):
        value = value[int(key)] if isinstance(value, list) else value[key]
    print(value if isinstance(value, str) else json.dumps(value, indent=2))' "$@"; }
```

`pick` prints the named fields of a JSON reply, using the Python in the API container.

## Approve a configuration

```bash
project=$(post projects '{"name": "Demo"}' | pick id)
template=$(get templates | pick items.0.id)
case=$(post cases "{\"project_id\": \"${project:?}\", \"template_id\": \"${template:?}\", \"name\": \"5 degrees\"}" | pick id)
proposal=$(post proposals "{\"case_id\": \"${case:?}\", \"parameters\": {\"angle_of_attack\": {\"value\": 5, \"unit\": \"deg\"}}}" | pick id)
post "proposals/${proposal:?}/validate" '{}' | pick status
```

```bash
configuration=$(get "proposals/${proposal:?}" | pick proposed_revision.configuration_sha256)
post "proposals/${proposal:?}/approve" "{\"configuration_sha256\": \"${configuration:?}\"}" | pick status
```

## Prepare the execution and review its plan

```bash
execution=$(post executions "{\"proposal_id\": \"${proposal:?}\"}" | pick id)
scripts/worker.sh prepare "${execution:?}"
get "executions/${execution:?}/plan" | pick plan.result_origin plan.result_statement plan.image plan.command
```

The plan already says `synthetic`, because the solver in this image is not the packaged one.

## Authorise and queue

```bash
plan=$(get "executions/${execution:?}/plan" | pick plan_sha256)
post "executions/${execution:?}/authorise" "{\"plan_sha256\": \"${plan:?}\", \"comment\": \"Demo\"}" | pick status
post "executions/${execution:?}/queue" '{}' | pick status
```

Nothing has started. The worker has to be run from a terminal.

## Run

```bash
scripts/worker.sh run "${execution:?}"
```

Read the summary and type `RUN 5`. The output begins with `STUB SOLVER, not OpenFOAM`.
Anything else than the phrase cancels the execution.

## Look at the outcome

```bash
get "executions/${execution:?}" | pick status result_origin status_detail
get "executions/${execution:?}/events" | pick items
get "executions/${execution:?}/assessment" | pick numerical_convergence physical_validation_status cl cd
get "executions/${execution:?}/artifacts?limit=100" | pick total items.0
```

The status is `COMPLETED` and the convergence `converged`, because the stub's numbers are
made to pass the criteria. They still mean nothing.

## Try to compare

A comparison needs two finished executions. Request a second one of the same configuration
and ask for the comparison too early:

```bash
second=$(post executions "{\"proposal_id\": \"${proposal:?}\"}" | pick id)
scripts/compare-executions.sh "${execution:?}" "${second:?}"
```

It shows `COMPLETED` and `PREPARING`, and stops without comparing. Now finish the second one.
It needs its own plan, authorisation and typed approval:

```bash
scripts/worker.sh prepare "${second:?}"
plan=$(get "executions/${second:?}/plan" | pick plan_sha256)
post "executions/${second:?}/authorise" "{\"plan_sha256\": \"${plan:?}\", \"comment\": \"Demo\"}" | pick status
post "executions/${second:?}/queue" '{}' | pick status
```

```bash
scripts/worker.sh run "${second:?}"
```

```bash
scripts/compare-executions.sh "${execution:?}" "${second:?}"
```

Both are `COMPLETED`, and the comparison is still `withheld`, because the results are
synthetic. No lift or drag is shown. With `--wait`, the command looks every five seconds until
both have finished. Ctrl-C stops only the waiting.

## Clean up

This works wherever you stopped, and also if you used the [workbench](workbench.md#checks-in-a-browser):

```bash
scripts/demo.sh clean "${demo:?}" && leave_demo
```

It removes this demonstration's containers, database, images and settings, and the directories of its
executions. It takes the IDs from the demonstration's own database, not from the terminal, and removes a
directory only if it holds the plan that is recorded there. Anything else is named and left alone, for
example an attempt whose preparation failed.

`leave_demo` comes from the settings that this terminal read at the start. It removes them, and sets
again what was exported here before, for example `POSTGRES_DB`.

In another terminal, use the path that `echo "$demo"` prints here, without `leave_demo`. Then run
`leave_demo` here.
