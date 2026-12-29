# M13 rehearsal: clean installation and demonstration

A test design for a local release candidate. It releases and accepts nothing.

| Mark | Meaning |
|---|---|
| **Checked** | The command or behaviour was read in the scripts, code or guides at `c64f395` (failure rows left unchanged: at `6eb29c1`). It was not run for M13 |
| **Proposed** | Not implemented or not yet done |
| **Waits for M11/M12** | Needs accepted wording and scope and a frozen tree, even where code is in the tree. Do not infer them |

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

**No cold installation has been observed for M13.** The closest earlier record is a fresh start in a local WSL clone with
cached images ([M10.6 review](reviews/M10.6-review.md)), with no cold build, public clone or minimum-version proof.
For each target host, record the output of the commands above, every build and pull with its times, exit status and
digests, the disk and memory used, first use, teardown and what is left. Keep the first failure. A command that exits 0
can still warn or change something, so read its output.

## 2. Serial suite

Run from the new clone at the candidate commit, in a new shell without the variables of section 1, in the order given.
`PRIVATE` is an existing private directory outside every repository. `step` holds the shared lock for one command and
its cleanup, and records the command, commit, tree, `git status`, times and exit status. No script takes the lock
itself, so do not wrap `step` in `flock` again. The chain stops at the first failure. Keep that failure even if a retry
passes, and record the retry and its suspected cause. `database.dump`, service logs and environment output are never
shared.

```bash
LOG=$(mktemp -d "${PRIVATE:?}/m13-XXXXXX") && export LOG
step() (  # step NAME COMMAND...
    name=$1; shift
    flock 9 || exit
    log=$(mktemp "$LOG/$name.$(date -u +%Y%m%dT%H%M%SZ).XXXXXX") || exit  # a retry overwrites nothing
    { printf 'command:'; printf ' %q' "$@"; echo
      git rev-parse HEAD 'HEAD^{tree}'; echo 'status before:'; git status --porcelain
      echo "start: $(date -u +%FT%TZ)"; } > "$log"
    "$@" 2>&1 | tee -a "$log"; code=${PIPESTATUS[0]}
    { echo "end: $(date -u +%FT%TZ)"; echo "exit: $code"; } >> "$log"
    printf '%s\t%s\t%s\t%s\t%s\n' "$code" "$name" "$(git rev-parse HEAD)" "$(git rev-parse 'HEAD^{tree}')" \
        "${log##*/}" >> "$LOG/exits.tsv"
    exit "$code"
) 9> /tmp/engineering-copilot-m11-m13.lock

browser=mcr.microsoft.com/playwright@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f

# The repository job of CI, then the build and the OpenFOAM version probe.
step shell bash -ec 'mapfile -t files < <(git ls-files "*.sh"); for f in "${files[@]}"; do bash -n "$f"; done
    shellcheck -x -P scripts --severity=warning "${files[@]}"' &&
step python bash -ec 'set -o pipefail
    git ls-files -z "*.py" | xargs -0 python3 -c "import ast, sys; [ast.parse(open(f).read(), f) for f in sys.argv[1:]]"' &&
step repository python3 scripts/check_repository.py &&
step build scripts/build.sh all --no-cache &&
step versions docker run --rm --network=none --read-only --tmpfs /tmp --cap-drop=ALL \
    --security-opt=no-new-privileges engineering-copilot/openfoam:1912 bash -ec '
        python --version
        dpkg-query -W openfoam libopenfoam
        command -v blockMesh checkMesh foamDictionary simpleFoam
        dpkg-query -W -f "\${Version}" openfoam | grep -qx "1912.200626-1+b1"
        blockMesh -help | grep "Using: OpenFOAM"' &&
# Engineering core and both study suites. test.sh discovers only tests/, so it runs neither study suite.
step core scripts/test.sh -v &&
step study-mesh scripts/study-mesh.sh test &&
step study-analysis scripts/study-analysis.sh test &&
step mesh scripts/check-mesh-variants.sh &&
mesh=$(sed -n 's/^Mesh evidence: //p' "$LOG"/mesh.* | tail -n 1) &&
step plots scripts/reproduce-plots.sh &&
step approval scripts/test-approval.sh "${mesh:?}" &&
step paraview scripts/test-paraview.sh &&
# API, workbench and worker.
step backend scripts/test-backend.sh &&
step app scripts/test-app.sh &&
step types scripts/frontend-types.sh --check &&
step frontend scripts/test-frontend.sh &&
step web scripts/test-web.sh &&
step worker scripts/test-worker.sh &&
# Real Chromium: recorded answers, both proxies, the workflow, and the outcomes of the worker.
step browser-image docker pull "$browser" &&
step browser-recorded scripts/test-browser.sh &&
step browser-isolated scripts/test-browser.sh isolated &&
step workflow scripts/test-workflow.sh &&
step browser-outcomes scripts/test-browser.sh outcomes &&
# Nothing changed, no solver or stub log and no execution is left.
step leftovers bash -ec 'git status --porcelain; test -z "$(git status --porcelain)"; git diff --exit-code
    test -z "$(find evidence -name simpleFoam.log -not -path "evidence/examples/*")"
    test -z "$(ls -A evidence/executions 2>/dev/null)"'
```

The film is made separately ([below](#4-film-and-media)).

- **Studies.** Both suites need the built OpenFOAM image. `study-mesh.sh test` runs its test files at the same time,
  each container limited to 4 CPUs and 6 GiB, and makes real meshes. Neither runs a solver. `scripts/test-m12.sh`, proposed in
  [ADR 0004](adr/0004-study-isolation.md), does not exist. That ADR belongs to M12 and is not reconciled here.
- **CI is not this list.** [ci.yml](../.github/workflows/ci.yml) runs on pull requests and pushes to its listed
  branches, or by hand. It has no study suite, Chromium check, workflow check or film.
- **Skips to record.** Without `EXECUTED_EVIDENCE` (original files of the two v0.3.0 acceptance runs), the recorded
  browser check does not hash those files. `isolated` has no executed pair and leaves out the recorded-only damaged and
  incompatible answers. `test-browser.sh live` is excluded. `outcomes` runs `test-worker.sh` a second time.
- **Counts.** Copy the counts each command prints, per suite. Do not add up or reuse counts from other trees.
- **Time.** From earlier local runs, the worker, browser and workflow checks and the old film took 36 to 42 minutes,
  without builds and the other suites. Allow 90 to 120 minutes per machine until measured.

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
| Ambiguous input: unit or value missing, two values in the original request, request contradicts the fields | The original request is stored word for word and interpreted by nothing. The offline assistant asks to clarify and never guesses | `copilot*.test.ts*` in `test-frontend.sh`. **Proposed**: the contradiction, by hand in a browser |
| Provider outage: unconfigured, timeout, unavailable, quota, malformed or unsupported answer, late answer after an edit | Labelled as unavailable, manual structured path works, no invented value, decision or launch, no secret in logs | `copilot.panel.test.tsx` in `test-frontend.sh`, with doubles: missing, failing, malformed, timeout, late answer. **Proposed**: a browser check with a deterministic unavailable and delayed provider, no external call. The browser checks use only the offline provider, and an API outage (`test-web.sh`) is not a provider outage |
| Database unavailable | 503 `database_unavailable`. A finished stub run is recovered, not repeated | `test-backend.sh`, `test-worker.sh outage` |
| Damaged evidence: each required file changed or missing, restored | 409 `evidence_integrity` on download. Comparison withheld, earlier values and charts disappear, records unchanged | `test-backend.sh`. **Proposed**: every kind of file a comparison requires, through both proxies, then restored, on disposable copies only |
| Damaged or truncated backup | Refused, no database left | `test-app.sh` |
| Unconverged run | Own page says not converged. No comparison | Stub `unconverged` in `test-worker.sh`, `outcomes`. Keep it apart from the archived failed run |
| Unsupported comparison: same run, synthetic, failed, unconverged, incompatible | 422 `same_run`, or withheld with all returned reasons. No coefficient, difference, chart or field | `test-backend.sh`, recorded and `isolated` browser checks, in both orders |
| Stale approval: other hash, superseded configuration, changed input, plan or image | 409 `configuration_hash_mismatch` or `plan_hash_mismatch`, or `revalidation_failed`. The launcher does not start | `test-backend.sh`, `test-worker.sh`, workflow |
| Interruption: Ctrl-C, killed worker, closed terminal, unanswered prompt | `interrupted`, `worker_lost`, `missing_exit_record` or `typed_approval_not_given`. `scripts/worker.sh recover` once. Never relaunched | `test-worker.sh`, `test-workflow.sh` |
| Recovery of the browser: lost answer, reload, interrupted polling, second tab, API restart | Read the records before acting. Same key only for the identical request | Workflow covers lost and unsent answers, and that a reload sends no write. **Proposed**: a lost committed answer then a reload, a second tab superseding a decision, restart and interrupted polling. Keys do not survive a reload |
| Duplicates: double click, repeated key, changed body with the same key, second attempt, two workers | One record and one event chain, or 409 `idempotency_key_reused`, `execution_in_progress`. One claim | Workflow, `test-backend.sh`, `test-worker.sh converged` |
| Forbidden: other origin or host, unlisted method or route, prepare, launch or recover from the interface | 400, 403, 405, 415 or 421. No endpoint launches. Run without a terminal refuses | `test-web.sh`, `test-app.sh`, `test-backend.sh`, `isolated` |

## 4. Film and media

**Proposed**: a 180 to 300 second film of the actual accepted workbench, planned here at 240 seconds. The existing
[demonstration](workbench-demo.md) is the legacy one: 21 scenes, 174 seconds, without the assistant. `demo.ts` throws
unless the total is 120 to 180, so it refuses 240 before filming. Its scenes, guard and transcript must change together,
which this document does not do. Until then this makes only the old film, in a directory outside every repository:
`step film scripts/test-browser.sh demo DIRECTORY`. No 180 to 300 second film exists and none was recorded for M13.
Narration and screens of the assisted part **wait for M11/M12**.

| Time | Screen | Label | Say, and no more |
|---|---|---|---|
| 0:00–0:25 | Scope and case | None | Local, one person, no authentication. NACA 0012, 1 m, 30 m/s, 0° and 5°. A script clicks and waits are cut |
| 0:25–0:55 | Assisted proposal and provider unavailable | Stub, simulated provider | **Waits for M11/M12.** Suggestions are not decisions. Manual entry remains. Without accepted wording, show the structured form |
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
The current `grep` checks only that each generated row is somewhere in the guide: a missing, repeated or reordered row
passes, and it reads neither the captions file nor the cards. Compare the whole sequence by hand until **proposed** code
does.

**External files.** Video, deck and full-size stills stay outside every repository; the tracked total has a 20 MB limit.
`demo` also leaves a staged copy in the ignored `evidence/browser-*/`. For each delivery:

```bash
(cd "$FILM" && sha256sum --check --strict SHA256SUMS && sha256sum SHA256SUMS)
```

Record that last hash separately. Check that `source.txt` names the candidate commit and tree with no changed file, and
that the list of files is complete. Someone who did not make the film watches all of it at normal speed with zero
dropped frames, reads every caption against the screen and the API, and looks for personal paths, names, secrets and
metadata. Confirm rights and credits (CC BY 4.0, [notices](../THIRD_PARTY_NOTICES.md)) before any sharing. Publication
is outside this rehearsal.

## 5. Walkthrough and presentation

Neither has been prepared or rehearsed.

- **Walkthrough (proposed).** A timed run by a person: assistant and its fallback, evidence explanation, the successful
  and the withheld comparison, provenance, the terminal boundary and cleanup. Today no check does this in one pass. The
  assisted check of `test-workflow.sh` ends at one unchecked draft, the old film leaves its attempt queued, and
  `outcomes` watches other, synthetic attempts.
- **Slides (proposed).** No deck, presenter notes or export is in the repository, and no producer is named here. It needs
  the case, scope, workflow, failure fallback, evidence and limitations, credits and reproduction steps, from reviewed
  public or labelled synthetic material. Keep it outside the repository with its notes, a hash list and an offline
  fallback. Another person checks offline display, legibility, links, metadata and rights.

## Before a verdict

| Depends on | Owner |
|---|---|
| Accepted M11 and M12 contracts and a frozen tree: assisted flow, outage checks, narration, screenshots, film | Their tasks |
| Candidate name and version, integration, `BOUND` timing and pending authorisations, target machines, media custody | Haibin |
| Record of the decisions on architecture and status | Codex |

A reviewer who did not produce the material repeats sections 1 to 5 from the frozen commit and records `PASS`, `FAIL` or
`unverified` for each machine and case. Producer logs alone give no verdict.
