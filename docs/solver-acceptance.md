# Manual acceptance with the real solver

Automated tests use a stub, so they show that the workflow behaves correctly and not that
OpenFOAM does. This procedure runs the real solver twice through the application. Each run
needs your authorisation and your typed approval. **No script may do this for you.**

Allow about 40 minutes, two free processor cores, 4 GB of memory and 1 GB of disk. Plug the
computer in and turn off sleep.

**Status for v0.3.0: not yet performed.**

Run everything in one Bash terminal, from the repository root, one block at a time. Blocks
marked **Decision** are yours to make. Read the output before them first. To see the steps
without CFD, follow the [demonstration](execution-demo.md).

## 1. Check the environment

```bash
unset OPENFOAM_IMAGE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES API_IMAGE_TAG
git status --short                  # must print nothing
git log --oneline -1                # the commit you want to accept
docker version --format '{{.Server.Version}}'     # 25 or later
docker compose version --short                    # 2.24 or later
df -h . | tail -1
docker image inspect --format '{{.Id}}' engineering-copilot/openfoam:1912 || scripts/build.sh openfoam
docker run --rm --network=none engineering-copilot/openfoam:1912 grep -c 'STUB SOLVER' /usr/bin/simpleFoam
```

The last command must print `0`. Then run the engineering tests:

```bash
scripts/test.sh
```

## 2. Start the application

`init` creates the settings, or adds only what is missing from existing ones.

```bash
scripts/app.sh init
scripts/app.sh build
docker compose up --detach --wait db
```

If you already have a database, back it up now, before it is migrated. On a new
installation the backup is empty and harmless.

```bash
scripts/db.sh backup
```

```bash
scripts/app.sh up
scripts/app.sh import-baseline
```

## 3. Define helpers

They send requests and pick fields from the replies. None of them decides anything. `keep`
remembers an ID in this terminal and in a file. If you open another terminal, go to the
repository root and paste this block again.

```bash
api=http://$(docker compose port api 8000)/api/v1
ids=$HOME/ec-acceptance.ids; touch "$ids"; . "$ids"
get()  { curl -sS "$api/$1"; }
post() { curl -sS -X POST "$api/$1" -H 'Content-Type: application/json' -d "$2"; }
keep() { [ -n "$2" ] && printf -v "$1" %s "$2" && echo "$1=$2" | tee -a "$ids"; }
pick() { docker compose exec -T api python -c '
import json, sys
reply = json.load(sys.stdin)
if "error" in reply:
    sys.exit(json.dumps(reply["error"], indent=2))
for path in sys.argv[1:]:
    value = reply
    for key in path.split("."):
        value = value[int(key)] if isinstance(value, list) else value[key]
    print(value if isinstance(value, str) else json.dumps(value, indent=2))' "$@"; }
```

To start over, delete `~/ec-acceptance.ids` and choose another project name.

## 4. Create the project and two cases

There is one case per angle, because a case has only one approved configuration at a time.

```bash
keep project "$(post projects '{"name": "v0.3.0 acceptance"}' | pick id)"
keep template "$(get templates | pick items.0.id)"
keep case0 "$(post cases "{\"project_id\": \"$project\", \"template_id\": \"$template\", \"name\": \"0 degrees\"}" | pick id)"
keep case5 "$(post cases "{\"project_id\": \"$project\", \"template_id\": \"$template\", \"name\": \"5 degrees\"}" | pick id)"
```

## 5. Propose and review the configurations

```bash
keep proposal0 "$(post proposals "{\"case_id\": \"$case0\", \"original_request\": \"Acceptance at 0 degrees\", \"parameters\": {\"angle_of_attack\": {\"value\": 0, \"unit\": \"deg\"}}}" | pick id)"
keep proposal5 "$(post proposals "{\"case_id\": \"$case5\", \"original_request\": \"Acceptance at 5 degrees\", \"parameters\": {\"angle_of_attack\": {\"value\": 5, \"unit\": \"deg\"}}}" | pick id)"
post proposals/$proposal0/validate '{}' | pick status
post proposals/$proposal5/validate '{}' | pick status
```

Both must be `AWAITING_APPROVAL`. Review each one:

```bash
get proposals/$proposal0 | pick validation proposed_revision.configuration.physical proposed_revision.configuration.derived proposed_revision.configuration_sha256
```

```bash
get proposals/$proposal5 | pick validation proposed_revision.configuration.physical proposed_revision.configuration.derived proposed_revision.configuration_sha256
```

Check 30 m/s, Reynolds number 2,000,000, the angle, and lift and drag directions that are
turned by that angle. The hash for 5° is `113885156bac…`.

**Decision: approve the 0° configuration.** This does not permit a solver run.

```bash
post proposals/$proposal0/approve "{\"configuration_sha256\": \"$(get proposals/$proposal0 | pick proposed_revision.configuration_sha256)\"}" | pick status
```

**Decision: approve the 5° configuration.**

```bash
post proposals/$proposal5/approve "{\"configuration_sha256\": \"$(get proposals/$proposal5 | pick proposed_revision.configuration_sha256)\"}" | pick status
```

## 6. Prepare the executions

This generates and checks the meshes. No solver is involved.

```bash
keep execution0 "$(post executions "{\"proposal_id\": \"$proposal0\"}" | pick id)"
keep execution5 "$(post executions "{\"proposal_id\": \"$proposal5\"}" | pick id)"
scripts/worker.sh prepare $execution0
scripts/worker.sh prepare $execution5
```

Do not change any project file or switch branches from here until both runs have ended.
Most changes would end the authorisations. See
[what ends an authorisation](execution.md#what-ends-an-authorisation).

## 7. Inspect the plans

```bash
get executions/$execution0/plan | pick plan.result_origin plan.configuration plan.mesh.quality plan.solver plan.image plan.command plan.code plan_sha256
sha256sum evidence/executions/$execution0/plan.json
```

```bash
get executions/$execution5/plan | pick plan.result_origin plan.configuration plan.mesh.quality plan.solver plan.image plan.command plan.code plan_sha256
sha256sum evidence/executions/$execution5/plan.json
```

Authorise a plan only if:

- `result_origin` is `executed`. If it is `synthetic`, stop. The solver is not the packaged one.
- the configuration has the right angle, 30 m/s and Reynolds number 2,000,000
- the mesh passed with 80,640 cells
- the solver package is `1912.200626-1+b1`, and the image is the one from step 1
- `git_commit` is the commit from step 1 and `modified_files` is 0
- `plan_sha256` equals the hash of the file

## 8. Authorise and queue

**Decision: authorise one run at 0°.**

```bash
post executions/$execution0/authorise "{\"plan_sha256\": \"$(get executions/$execution0/plan | pick plan_sha256)\", \"comment\": \"Acceptance\"}" | pick status
```

**Decision: authorise one run at 5°.**

```bash
post executions/$execution5/authorise "{\"plan_sha256\": \"$(get executions/$execution5/plan | pick plan_sha256)\", \"comment\": \"Acceptance\"}" | pick status
```

```bash
post executions/$execution0/queue '{}' | pick status
post executions/$execution5/queue '{}' | pick status
```

Still nothing has started.

## 9. Launch 0°

**Decision.** The command shows the case and stops at a prompt. Read it, and type the phrase
yourself only if you want the solver to start. Anything else cancels this execution.

```bash
scripts/worker.sh run $execution0
```

It takes about 10 minutes. Leave the terminal open. To stop it, press Ctrl-C.

To follow it, open a second terminal at the repository root, paste the helpers from step 3,
and use:

```bash
get executions/$execution0 | pick status heartbeat_at
grep '^Time = ' evidence/executions/$execution0/run/simpleFoam.log | tail -n 1     # of 2000
```

## 10. Launch 5°

**Decision.** As above, about 12 minutes.

```bash
scripts/worker.sh run $execution5
```

## 11. Inspect the assessments

```bash
get executions/$execution0 | pick status result_origin status_detail
get executions/$execution0/assessment | pick numerical_convergence physical_validation_status stable_from_iteration cl cd final_window yplus_min yplus_max warnings
```

```bash
get executions/$execution5 | pick status result_origin status_detail
get executions/$execution5/assessment | pick numerical_convergence physical_validation_status stable_from_iteration cl cd final_window yplus_min yplus_max warnings
```

| Check | 0° | 5° |
|---|---|---|
| `status`, `result_origin` | `COMPLETED`, `executed` | `COMPLETED`, `executed` |
| `numerical_convergence` | `converged` | `converged` |
| `physical_validation_status` | `not_validated` | `not_validated` |
| `cl`, within 1e-5 | 0 | 0.5272136 |
| `cd`, within 1e-6 | 0.0088058 | 0.0116359 |

## 12. Compare

```bash
keep run0 "$(get executions/$execution0 | pick run_id)"
keep run5 "$(get executions/$execution5 | pick run_id)"
post comparisons "{\"reference_run_id\": \"$run0\", \"other_run_id\": \"$run5\"}" | pick status reasons differences
```

The status must be `compared` without reasons, with a Cl difference of about 0.5272 and a Cd
difference of about 0.00283.

Then compare both runs with the published baseline in every quantity:

```bash
scripts/assess.sh evidence/executions/$execution0/run evidence/executions/$execution5/run
review=$(ls -dt evidence/review-* | head -n 1)
scripts/verify-release.sh evidence/executions/$execution0/run evidence/executions/$execution5/run $review
```

It must end with `PASS: fresh runs reproduce the archived baseline`.

## 13. Verify the evidence

Every recorded file must still have its recorded hash:

```bash
for execution in $execution0 $execution5; do
  for offset in 0 100; do get "executions/$execution/artifacts?limit=100&offset=$offset"; echo; done |
    docker compose exec -T api python -c '
import json, sys
for line in filter(str.strip, sys.stdin):
    for item in json.loads(line)["items"]:
        print(item["sha256"] + "  " + item["name"])' > /tmp/ec-acceptance.sha256
  wc -l < /tmp/ec-acceptance.sha256
  (cd evidence/executions/$execution && sha256sum --check --quiet /tmp/ec-acceptance.sha256) && echo "intact: $execution"
done
```

The audit trail must show each step once, with `ec_app` for your decisions and `ec_worker`
for the worker:

```bash
get executions/$execution0/events | pick items
```

The published baseline must be untouched. This must print nothing:

```bash
git status --short
```

Back up the records and keep a copy of the evidence:

```bash
scripts/db.sh backup
tar -czf "backups/executions-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" evidence/executions
```

## 14. Stop

```bash
scripts/app.sh stop
```

The database volume and evidence stay. `scripts/app.sh up` continues where you left off.

## If something goes wrong

- **A run fails.** Keep its directory. Look at `status_detail` and `run/console.log`. Do not
  edit the evidence.
- **The worker or computer stopped.** Wait two minutes, then `scripts/worker.sh recover`. It
  records what happened and launches nothing.
- **You want to try again.** Request a new execution of the same proposal, from step 6. It
  needs a new plan, authorisation and typed approval.

Agreement with the baseline shows that the workflow reproduces earlier numbers. It is not
physical validation.
