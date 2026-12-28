# M13 rehearsal: clean installation and demonstration

A test design for a local release candidate. It releases and accepts nothing.

| Mark | Meaning |
|---|---|
| **Checked** | The command or behaviour was read in the scripts, code or guides at `6eb29c1`. It was not run for M13 |
| **Proposed** | Not implemented or not yet done |
| **Waits for M11/M12** | Needs an accepted contract and a frozen tree. Do not infer their scope |

Nothing below has been rehearsed. Each pass records its own results, outside the repository.

## Rules

- No real solver run, and no answer to an approval prompt by script or agent. `test-approval.sh` and `test-worker.sh`
  answer only the prompt of a stub that they have verified themselves.
- A dedicated x86-64 Linux or WSL 2 machine with its own Docker Engine, no other installation or jobs. Docker access
  is administrator access. No Docker Desktop, GPU, or Node.js or OpenFOAM on the host.
- Only new, disposable resources and public or invented data. Never `test-browser.sh live`, a personal database,
  `docker ... prune`, or a change under `results/baseline/` or an existing `evidence/` run.
- One heavy check at a time. On a shared host every worktree takes the same lock, which covers the command and its cleanup:
  `flock /tmp/engineering-copilot-m11-m13.lock <command>`.
- `scripts/app.sh init`, `build` and `up` without the settings of `demo.sh` act on the installation of the checkout.
  Use them only on the dedicated machine.

## 1. Cold installation

Needed: Docker Engine 25 and Compose 2.24 or later with build support, Bash, Git, GNU coreutils and findutils, sed, awk,
grep, diff, curl, Python 3, ShellCheck, and `script` and `flock` from util-linux. Disk and memory minima are **unverified**.
Start with 4 CPUs, 8 to 12 GiB of memory and 20 GiB free, and measure.

In a new shell that has no `COMPOSE_*`, `POSTGRES_*`, `EC_*`, `*_IMAGE*`, `*_PORT` or `EXECUTED_EVIDENCE` variable,
with the absolute path of a local clone, a new directory and the full commit of the candidate. Stop at the first failure:

```bash
git clone --no-local "$SOURCE" "$NEW" && cd "$NEW"
git checkout --detach "$RC_SHA"
test "$(git rev-parse HEAD)" = "$RC_SHA" && test -z "$(git status --porcelain)"
git rev-parse HEAD 'HEAD^{tree}'
uname -sm; nproc; df -h .; free -h
docker version --format '{{.Server.Version}}'
docker compose version --short
docker ps -a; docker volume ls; docker network ls; docker image ls   # expect nothing of this project
```

Builds and pulls need the network. Base images and the browser are pinned by digest, and packages by version or lock
file. Debian dependencies can change or disappear ([reproducibility](reproducibility.md#what-is-pinned)): record a
failed build, and pin nothing else silently.

### See it working, with disposable services

No solver image is needed for the archived results. The names below make the installation removable without
touching another one. In the same shell:

```bash
tmp=$(mktemp -d)
export COMPOSE_PROJECT_NAME="ec-m13-$$" COMPOSE_ENV_FILES="$tmp/env" POSTGRES_DB=engineering_copilot
export API_PORT=0 WEB_PORT=0 API_IMAGE_TAG="ec-m13-$$" WEB_IMAGE_TAG="ec-m13-$$"
scripts/app.sh init
scripts/app.sh build
scripts/app.sh up
scripts/app.sh import-baseline      # run it twice: the second adds 0 records
scripts/web.sh build
scripts/web.sh up                   # prints the address
```

Remove it in the same shell, which also deletes its database:

```bash
[[ "$COMPOSE_PROJECT_NAME" == ec-m13-* ]] && scripts/web.sh stop && docker compose down --volumes
docker image rm "engineering-copilot/api:$API_IMAGE_TAG" "engineering-copilot/web:$WEB_IMAGE_TAG"
rm -rf -- "${tmp:?}"                # it holds passwords
```

Then leave the shell. With the OpenFOAM image, `scripts/demo.sh start` gives a stub installation instead
([steps and cleanup](execution-demo.md)).

## 2. Serial suite

Run from the new clone in the order given, each command under the lock. Keep the first failure even if a retry passes,
and record the retry and its suspected cause. Logs go to a new private directory outside the repository: `export LOG=...`.
`database.dump`, service logs and environment output are never shared.

First the shell, Python and repository checks of the `repository` job in [ci.yml](../.github/workflows/ci.yml), and its
OpenFOAM version probe after the build. Then:

```bash
scripts/build.sh all --no-cache
scripts/test.sh -v
scripts/check-mesh-variants.sh 2>&1 | tee "$LOG/mesh.log"
mesh=$(sed -n 's/^Mesh evidence: //p' "$LOG/mesh.log")
scripts/reproduce-plots.sh
scripts/test-approval.sh "${mesh:?}"
scripts/test-paraview.sh
scripts/test-backend.sh
scripts/test-app.sh
scripts/frontend-types.sh --check
scripts/test-frontend.sh
scripts/test-web.sh
scripts/test-worker.sh
docker pull mcr.microsoft.com/playwright@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f
scripts/test-browser.sh
scripts/test-browser.sh isolated
scripts/test-workflow.sh
scripts/test-browser.sh outcomes
git status --porcelain; git diff --exit-code
```

The film is made separately ([below](#4-film-and-media)). From earlier local runs, the worker, browser and workflow
checks and the old film took 36 to 42 minutes, without builds and the other suites. Allow 90 to 120 minutes per machine
until measured.

Record one line per command in this form. A value that was not observed is `unavailable` with its reason, never blank,
zero or copied from an earlier run.

| Field | Entry |
|---|---|
| Command and arguments | |
| Commit, tree, `git status` before | |
| Machine: OS, architecture, Docker, Compose, CPUs, memory, free disk | |
| Image IDs or digests used | |
| UTC start and end, cold or cached | |
| Exit status (captured with `pipefail`) | |
| Passed, failed, skipped, and skipped inputs | |
| Attempts, with the reason for each retry | |
| Leftover containers, volumes, networks, tags, `evidence/executions/` | |

The worker and approval tests keep their stub image tags. Check leftovers after failures and interruptions too. `test-workflow.sh` only warns if the containers of an existing
installation changed, so compare `docker ps` yourself.

## 3. Failure and recovery cases

For every case: the message the person sees, no unintended write or launch, and no result where none is justified.
Compare `scripts/db.sh fingerprint` before and after each refusal or read. "Covered" names a check that exists, not one
that was run.

| Case | Expected | Covered, and **proposed** additions |
|---|---|---|
| Invalid input: unsupported angle or speed, wrong unit, non-finite number, unknown field, command or path | Refused or closed with reasons, nothing run | `test-backend.sh`, `test.sh`, `isolated` |
| Ambiguous input: unit or value missing, two values in the original request, request contradicts the fields | The request is stored word for word and interpreted by nothing. Only stated fields and template defaults count, both shown for review | Today: manual check. **Waits for M11/M12**: ask or refuse, never guess |
| Provider outage: unconfigured, timeout, unavailable, quota, malformed or unsupported answer, late answer after an edit | Labelled as unavailable, manual structured path works, no invented value, decision or launch, no secret in logs | **Waits for M11/M12**, with a deterministic fake provider and no external call. An API outage (`test-web.sh`) is not a provider outage |
| Database unavailable | 503 `database_unavailable`. A finished stub run is recovered, not repeated | `test-backend.sh`, `test-worker.sh outage` |
| Damaged evidence: each required file changed or missing, restored | 409 `evidence_integrity` on download. Comparison withheld, earlier values and charts disappear, records unchanged | `test-backend.sh`. **Proposed**: through both proxies, on disposable copies only |
| Damaged or truncated backup | Refused, no database left | `test-app.sh` |
| Unconverged run | Own page says not converged. No comparison | Stub `unconverged` in `test-worker.sh`, `outcomes`. Keep it apart from the archived failed run |
| Unsupported comparison: same run, synthetic, failed, unconverged, incompatible | 422 `same_run`, or withheld with all returned reasons. No coefficient, difference, chart or field | `test-backend.sh`, recorded and `isolated` browser checks, in both orders |
| Stale approval: other hash, superseded configuration, changed input, plan or image | 409 `configuration_hash_mismatch` or `plan_hash_mismatch`, or `revalidation_failed`. The launcher does not start | `test-backend.sh`, `test-worker.sh`, workflow |
| Interruption: Ctrl-C, killed worker, closed terminal, unanswered prompt | `interrupted`, `worker_lost`, `missing_exit_record` or `typed_approval_not_given`. `scripts/worker.sh recover` once. Never relaunched | `test-worker.sh`, `test-workflow.sh` |
| Recovery of the browser: lost answer, reload, interrupted polling, second tab, API restart | Read the records before acting. Same key only for the identical request | Workflow covers lost and unsent answers. **Proposed**: reload, two tabs, restart. Keys do not survive a reload |
| Duplicates: double click, repeated key, changed body with the same key, second attempt, two workers | One record and one event chain, or 409 `idempotency_key_reused`, `execution_in_progress`. One claim | Workflow, `test-backend.sh`, `test-worker.sh converged` |
| Forbidden: other origin or host, unlisted method or route, prepare, launch or recover from the interface | 400, 403, 405, 415 or 421. No endpoint launches. Run without a terminal refuses | `test-web.sh`, `test-app.sh`, `test-backend.sh`, `isolated` |

## 4. Film and media

**Proposed**: 240 seconds of the actual accepted workbench. The existing [demonstration](workbench-demo.md) is 174
seconds and `demo.ts` refuses anything outside 120 to 180, so its scenes, guard and transcript change together, to 180
to 300. Until then `scripts/test-browser.sh demo DIRECTORY` makes only the old film. Narration and screens of the
assisted part **wait for M11/M12**.

| Time | Screen | Label | Say, and no more |
|---|---|---|---|
| 0:00–0:25 | Scope and case | None | Local, one person, no authentication. NACA 0012, 1 m, 30 m/s, 0° and 5°. A script clicks and waits are cut |
| 0:25–0:55 | Assisted proposal and provider unavailable | Stub, simulated provider | **Waits for M11/M12.** Suggestions are not decisions. Manual entry remains. Without M11/M12, show the structured form |
| 0:55–1:35 | Review, hashes, two decisions, plan, queue | Isolated stub | Neither decision starts a solver |
| 1:35–2:00 | Terminal handoff | Isolated stub | The command is shown as text. A person types the third approval at a terminal. Without one the worker refuses |
| 2:00–2:25 | Archived 5° run: field, residuals, forces | Real, archived | Recorded earlier with OpenFOAM v1912, not solved now |
| 2:25–2:55 | Successful comparison, 0° and 5° | Real, archived | 5° minus 0° as the API returns it. Numerically converged |
| 2:55–3:20 | Withheld comparison, failed run and 5° | Real, archived | Every returned reason. No values or charts |
| 3:20–3:45 | Uncertainty | Real, archived | Not physically validated. One mesh, no experiment. At the 5° suction peak y+ is about 3.4 ([limitations](known-limitations.md#engineering)) |
| 3:45–4:00 | Evidence, provenance, reproduction | None | Hashes, commit, how to repeat it |

**Handoff.** In the film the script starts the worker without a terminal, it refuses, and the attempt stays queued.
Showing that attempt finished would need a person to type the phrase, which only Haibin can decide to do, with the
[stub demonstration](execution-demo.md). Never present a separate synthetic outcome as the outcome of the queued
attempt: announce the change of attempt.

**Captions and transcript.** At most 17 characters a second, 170 characters and two lines, checked in the picture. Cue
order, text, times and title or terminal cards equal the table in the guide, with no extra, missing or repeated row.
The current `grep` checks only that each generated row is in the guide, so compare the whole sequence by hand until
**proposed** code does.

**External files.** Video, deck and full-size stills stay outside every repository; the tracked total has a 10 MB limit.
`demo` also leaves a staged copy in the ignored `evidence/browser-*/`. For each delivery:

```bash
(cd "$FILM" && sha256sum --check --strict SHA256SUMS && sha256sum SHA256SUMS)
```

Record that last hash separately. Check that `source.txt` names the candidate commit and tree with no changed file, and
that the list of files is complete. Someone who did not make the film watches all of it at normal speed with zero
dropped frames, reads every caption against the screen and the API, and looks for personal paths, names, secrets and
metadata. Confirm rights and credits (CC BY 4.0, [notices](../THIRD_PARTY_NOTICES.md)) before any sharing. Publication
is outside this rehearsal.

## Before a verdict

| Depends on | Owner |
|---|---|
| Accepted M11 and M12 contracts and a frozen tree: assisted flow, outage checks, narration, screenshots, film | Their tasks |
| Candidate name and version, integration, `BOUND` timing and pending authorisations, target machines, media custody | Haibin |
| Record of the decisions on architecture and status | Codex |

A reviewer who did not produce the material repeats sections 1 to 4 from the frozen commit and records `PASS`, `FAIL` or
`unverified` for each machine and case. Producer logs alone give no verdict.
