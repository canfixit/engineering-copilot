# Manual acceptance with the real solver

Automated tests use a stub, so they show that the workflow behaves correctly and not that
OpenFOAM does. This procedure runs the real solver twice through the application. Each run
needs your authorisation and your typed approval. **No script may do this for you.**

Allow about 40 minutes, two free processor cores, 4 GB of memory and 1 GB of disk. Plug the
computer in and turn off sleep.

**Status for v0.3.0: passed on 26 December 2026.** See the
[record](release-verification-v0.3.0.md). Repeat it after a change to how the solver is
launched, or on another computer.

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

They send requests, read replies and compare values. None of them decides anything. IDs are
kept in this terminal and in a file, so you never copy one. If a request fails, its ID is
cleared along with every ID made from it, and commands that need them refuse to run.

If you open another terminal, go to the repository root, repeat the `unset` line of step 1
and paste this block again.

```bash
# Acceptance helpers
unset api project template {case,proposal,config,execution,plan}{0,5}
ids=$HOME/ec-acceptance.ids; touch "$ids"; . "$ids"
api=$(docker compose port api 8000) && api=http://$api/api/v1

# Print the reply only if the request succeeded. Otherwise print the error.
request() {
  local reply status
  reply=$(curl -sS --max-time 60 -w '\n%{http_code}' "$@") ||
    { echo 'FAILED: no answer from the API.' >&2; return 1; }
  status=${reply##*$'\n'}; reply=${reply%$'\n'*}
  case $status in
    2??) printf '%s\n' "$reply";;
    *) echo "FAILED: HTTP $status: $reply" >&2; return 1;;
  esac
}
get()  { request "${api:?The API is not running}/${1:?}"; }
post() { request -X POST "${api:?The API is not running}/${1:?}" -H 'Content-Type: application/json' -d "${2:?}"; }

# Print the named fields of a JSON reply, or nothing if any of them is missing.
pick() { docker compose exec -T api python -c '
import json, sys
text = sys.stdin.read()
if not text.strip():
    sys.exit("FAILED: there is no reply to read.")
try:
    reply = json.loads(text)
except ValueError:
    sys.exit("FAILED: the reply is not JSON: " + text[:300])
found = []
for path in sys.argv[1:]:
    value = reply
    try:
        for key in path.split("."):
            value = value[int(key)] if isinstance(value, list) else value[key]
    except (KeyError, IndexError, TypeError, ValueError):
        sys.exit("FAILED: the reply has no " + path)
    found.append(value if isinstance(value, str) else json.dumps(value, indent=2))
print("\n".join(found))' "$@"; }

# Set and save an ID or hash. Whatever was made from an earlier value is cleared, and
# without a valid new value the earlier one is cleared too.
keep() {
  local name=${1:?} value=${2:-} kind=${1%[05]} item number clear=
  local numbers=${name#"$kind"}
  [[ $value =~ ^([0-9a-f]{64}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$ ]] || value=
  if [[ -n $value && $value == "${!name:-}" ]]; then echo "$name=$value"; return; fi
  [[ $kind == project || $kind == template ]] && clear=yes
  for item in case proposal config execution plan; do
    if [[ -n $clear ]]; then
      for number in ${numbers:-0 5}; do unset "$item$number"; echo "$item$number=" >> "$ids"; done
    fi
    [[ $item == "$kind" ]] && clear=yes
  done
  printf -v "$name" %s "$value"; echo "$name=$value" >> "$ids"
  if [[ -z $value ]]; then
    echo "FAILED: no value for $name. It is cleared, with everything made from it." >&2; return 1
  fi
  echo "$name=$value"
}

# check 0|5: is this the execution of the case, proposal, configuration and angle that you
# approved? Only then is the hash of its plan kept for step 8. It authorises nothing.
check() {
  local names wanted found i wrong=
  unset "plan${1:?}"; echo "plan$1=" >> "$ids"
  case $1 in
    0) set -- 0 "${case0:?}" "${proposal0:?}" "${config0:?}" "${execution0:?}";;
    5) set -- 5 "${case5:?}" "${proposal5:?}" "${config5:?}" "${execution5:?}";;
    *) echo 'Use check 0 or check 5.' >&2; return 1;;
  esac
  names=('proposal: case' 'proposal: status' 'proposal: approved configuration' 'proposal: angle'
    'execution: ID' 'execution: proposal' 'execution: configuration' 'execution: status'
    'plan: execution' 'plan: case' 'plan: proposal' 'plan: configuration' 'plan: angle')
  wanted=("$2" APPROVED "$4" "$1.0" "$5" "$3" "$4" AWAITING_EXECUTION_APPROVAL "$5" "$2" "$3" "$4" "$1")
  mapfile -t found < <(
    get "proposals/$3" | pick case_id status decision.configuration_sha256 proposed_revision.angle_of_attack_deg &&
    get "executions/$5" | pick id proposal_id configuration_sha256 status &&
    get "executions/$5/plan" | pick plan.execution_id plan.case.id plan.configuration.proposal_id \
      plan.configuration.sha256 plan.configuration.angle_of_attack_deg plan_sha256 &&
    sha256sum "evidence/executions/$5/plan.json" | cut -d' ' -f1)
  names+=('plan: hash of the file'); wanted+=("${found[13]:-a plan hash}")
  found=("${found[@]:0:13}" "${found[14]:-}")
  for i in "${!names[@]}"; do
    if [[ ${found[i]:-} == "${wanted[i]}" ]]; then echo "ok     ${names[i]}: ${wanted[i]}"
    else echo "WRONG  ${names[i]}: expected ${wanted[i]}, found ${found[i]:-nothing}" >&2; wrong=yes; fi
  done
  if [[ -n $wrong ]]; then echo "FAILED: do not authorise the $1 degree execution." >&2; return 1; fi
  keep "plan$1" "${found[13]}"
}

# intact ID: does every recorded file of an execution still have its recorded hash?
intact() {
  local list
  list=$({ get "executions/${1:?}/artifacts?limit=100" && get "executions/$1/artifacts?limit=100&offset=100"; } |
    docker compose exec -T api python -c '
import json, sys
pages = [json.loads(line) for line in sys.stdin if line.strip()]
items = [item for page in pages for item in page["items"]]
if not items or len(items) != pages[0]["total"]:
    sys.exit("FAILED: the list of files is incomplete.")
print("\n".join(str(item["sha256"]) + "  " + item["name"] for item in items))') || return 1
  (cd "evidence/executions/$1" && sha256sum --check --quiet --strict <<< "$list") || return 1
  echo "intact: $1, $(wc -l <<< "$list") files"
}
```

**Whenever you see `FAILED`, `WRONG` or `parameter null or not set`, stop.** Read the message,
fix the cause and repeat only the lines that failed. Do not go on to the next block, and do
not repeat a line that created something: its name is taken, and its ID would be cleared.

To start over, delete `~/ec-acceptance.ids`, paste the helpers again and choose another
project name.

## 4. Create the project and two cases

There is one case per angle, because a case has only one approved configuration at a time.

```bash
keep project "$(post projects '{"name": "v0.3.0 acceptance"}' | pick id)"
keep template "$(get templates | pick items.0.id)"
keep case0 "$(post cases "{\"project_id\": \"${project:?}\", \"template_id\": \"${template:?}\", \"name\": \"0 degrees\"}" | pick id)"
keep case5 "$(post cases "{\"project_id\": \"${project:?}\", \"template_id\": \"${template:?}\", \"name\": \"5 degrees\"}" | pick id)"
```

## 5. Propose and review the configurations

```bash
keep proposal0 "$(post proposals "{\"case_id\": \"${case0:?}\", \"original_request\": \"Acceptance at 0 degrees\", \"parameters\": {\"angle_of_attack\": {\"value\": 0, \"unit\": \"deg\"}}}" | pick id)"
keep proposal5 "$(post proposals "{\"case_id\": \"${case5:?}\", \"original_request\": \"Acceptance at 5 degrees\", \"parameters\": {\"angle_of_attack\": {\"value\": 5, \"unit\": \"deg\"}}}" | pick id)"
post "proposals/${proposal0:?}/validate" '{}' | pick status
post "proposals/${proposal5:?}/validate" '{}' | pick status
```

Both must be `AWAITING_APPROVAL`. Review each one:

```bash
get "proposals/${proposal0:?}" | pick validation proposed_revision.configuration.physical proposed_revision.configuration.derived
keep config0 "$(get "proposals/${proposal0:?}" | pick proposed_revision.configuration_sha256)"
```

```bash
get "proposals/${proposal5:?}" | pick validation proposed_revision.configuration.physical proposed_revision.configuration.derived
keep config5 "$(get "proposals/${proposal5:?}" | pick proposed_revision.configuration_sha256)"
```

Check 30 m/s, Reynolds number 2,000,000, the angle, and lift and drag directions that are
turned by that angle. The hash for 5° is `113885156bac…`. `keep` holds on to the hashes you
have just seen, and the approvals below use exactly those.

**Decision: approve the 0° configuration.** This does not permit a solver run.

```bash
post "proposals/${proposal0:?}/approve" "{\"configuration_sha256\": \"${config0:?}\"}" | pick status
```

**Decision: approve the 5° configuration.**

```bash
post "proposals/${proposal5:?}/approve" "{\"configuration_sha256\": \"${config5:?}\"}" | pick status
```

## 6. Prepare the executions

This generates and checks the meshes. No solver is involved.

```bash
keep execution0 "$(post executions "{\"proposal_id\": \"${proposal0:?}\"}" | pick id)"
keep execution5 "$(post executions "{\"proposal_id\": \"${proposal5:?}\"}" | pick id)"
scripts/worker.sh prepare "${execution0:?}"
scripts/worker.sh prepare "${execution5:?}"
```

Do not change any project file or switch branches from here until both runs have ended.
Most changes would end the authorisations. See
[what ends an authorisation](execution.md#what-ends-an-authorisation).

## 7. Inspect the plans

```bash
get "executions/${execution0:?}/plan" | pick plan.result_origin plan.configuration plan.mesh.quality plan.solver plan.image plan.command plan.code
check 0
```

```bash
get "executions/${execution5:?}/plan" | pick plan.result_origin plan.configuration plan.mesh.quality plan.solver plan.image plan.command plan.code
check 5
```

`check` compares the case, proposal, approved configuration, angle, execution and the hash of
the plan file with what you created and approved above. Without its result, step 8 refuses to
run. It cannot judge the rest of the plan for you. Authorise a plan only if:

- `check` printed only `ok` lines and then the plan's hash
- `result_origin` is `executed`. If it is `synthetic`, stop. The solver is not the packaged one.
- the configuration has the right angle, 30 m/s and Reynolds number 2,000,000
- the mesh passed with 80,640 cells
- the solver package is `1912.200626-1+b1`, and the image is the one from step 1
- `git_commit` is the commit from step 1 and `modified_files` is 0

## 8. Authorise and queue

**Decision: authorise one run at 0°.**

```bash
post "executions/${execution0:?}/authorise" "{\"plan_sha256\": \"${plan0:?}\", \"comment\": \"Acceptance\"}" | pick status
```

**Decision: authorise one run at 5°.**

```bash
post "executions/${execution5:?}/authorise" "{\"plan_sha256\": \"${plan5:?}\", \"comment\": \"Acceptance\"}" | pick status
```

```bash
post "executions/${execution0:?}/queue" '{}' | pick status
post "executions/${execution5:?}/queue" '{}' | pick status
```

Still nothing has started.

## 9. Launch 0°

**Decision.** The command shows the case and stops at a prompt. Read it, and type the phrase
yourself only if you want the solver to start. Anything else cancels this execution.

```bash
scripts/worker.sh run "${execution0:?}"
```

The terminal must say `Claimed execution` with the ID of `execution0`. It takes about 10
minutes. Leave the terminal open. To stop it, press Ctrl-C.

To follow it, open a second terminal at the repository root, paste the helpers from step 3,
and use:

```bash
get "executions/${execution0:?}" | pick status heartbeat_at
grep '^Time = ' "evidence/executions/${execution0:?}/run/simpleFoam.log" | tail -n 1     # of 2000
```

## 10. Launch 5°

**Decision.** As above, for `execution5`. It takes about 12 minutes.

```bash
scripts/worker.sh run "${execution5:?}"
```

## 11. Inspect the assessments

```bash
get "executions/${execution0:?}" | pick status result_origin status_detail
get "executions/${execution0:?}/assessment" | pick numerical_convergence physical_validation_status stable_from_iteration cl cd final_window yplus_min yplus_max warnings
```

```bash
get "executions/${execution5:?}" | pick status result_origin status_detail
get "executions/${execution5:?}/assessment" | pick numerical_convergence physical_validation_status stable_from_iteration cl cd final_window yplus_min yplus_max warnings
```

| Check | 0° | 5° |
|---|---|---|
| `status`, `result_origin` | `COMPLETED`, `executed` | `COMPLETED`, `executed` |
| `numerical_convergence` | `converged` | `converged` |
| `physical_validation_status` | `not_validated` | `not_validated` |
| `cl`, within 1e-5 | 0 | 0.5272136 |
| `cd`, within 1e-6 | 0.0088058 | 0.0116359 |

## 12. Compare

Both executions must be `COMPLETED` first. This shows their status, and compares the runs only
if both are:

```bash
scripts/compare-executions.sh "${execution0:?}" "${execution5:?}"
```

If one is unfinished, it says so and stops. Run it again later, or let it wait. It then looks
every five seconds, for up to an hour unless you add `--timeout` and a number of seconds:

```bash
scripts/compare-executions.sh --wait "${execution0:?}" "${execution5:?}"
```

It only reads. Ctrl-C stops the waiting and never the solver, so you can also use it in a
second terminal during step 10. It stops by itself if an execution fails, is cancelled or is
rejected.

It must print `Comparison: compared`, with a Cl difference of about 0.5272 and a Cd
difference of about 0.00283. If it prints `withheld`, it lists the reasons and no values. Do
not go on in that case.

Then compare both runs with the published baseline in every quantity:

```bash
review=$(scripts/assess.sh "evidence/executions/${execution0:?}/run" "evidence/executions/${execution5:?}/run" |
  tee /dev/stderr | sed -n 's/^Assessment: //p')
scripts/verify-release.sh "evidence/executions/${execution0:?}/run" "evidence/executions/${execution5:?}/run" "${review:?}"
```

It must end with `PASS: fresh runs reproduce the archived baseline`.

## 13. Verify the evidence

Every recorded file must still have its recorded hash. Both must print `intact`:

```bash
intact "${execution0:?}"
intact "${execution5:?}"
```

The audit trail must show each step once, with `ec_app` for your decisions and `ec_worker`
for the worker:

```bash
get "executions/${execution0:?}/events" | pick items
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
- **An ID was cleared, but the record exists.** For example, the reply to a request was lost.
  Read the ID again: `keep execution0 "$(get "executions?proposal_id=${proposal0:?}" | pick items.-1.id)"`.
  Then repeat step 7. The latest execution is the last one listed.
- **The worker or computer stopped.** Wait two minutes, then `scripts/worker.sh recover`. It
  records what happened and launches nothing.
- **You want to try again.** Request a new execution of the same proposal, from step 6. It
  needs a new plan, authorisation and typed approval.

Agreement with the baseline shows that the workflow reproduces earlier numbers. It is not
physical validation.
