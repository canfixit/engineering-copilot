# Demonstration of the workbench

A silent, captioned video of 4 minutes and 31 seconds, made from what Chromium shows of the
[workbench](workbench.md). It follows one question: what happens to lift and drag when a NACA 0012 aerofoil goes from
0° to 5° at 30 m/s, and how much confidence should we have in the results?

The video is not in this repository. A script makes it again, and this page has everything it says.

## What it is, and what it is not

| Label in the video | What is on the screen |
|---|---|
| Green: **Real, archived** | The [archived runs](../results/baseline/provenance/provenance.json) of OpenFOAM v1912, imported into a temporary database and only read. Also the opening and closing pages, which repeat their values |
| Yellow, striped, with a border: **Isolated stub** | A made-up project, its decisions and one attempt. A [stub](execution-demo.md) stands in for the solver, and **no CFD is run** |
| Purple, striped, with a border: **Offline assistance** | The [assistant](workbench.md#assistant) in the same made-up project. A fixed grammar in the page reads the words. No AI model is asked, and nothing is sent |
| Blue, striped: **Separate record** | A page about the live OpenAI model. The [recorded request](copilot-smoke-test.md) was made on another day, and is not part of this recording |

- **The archived results are not the outcome of the attempt.** The attempt stays queued and never runs. A title page says so
  before the results appear.
- **A script moves the pointer and clicks.** In use, the decisions are a person's. Nothing types the approval at the terminal,
  not even for the stub. The worker is started without a terminal, refuses, and the attempt stays queued.
- **It is not a recording in real time.** Every picture of the workbench is a real screen, but waiting for the page, the mesh
  and the plan is cut out. The speed says nothing about how long a step takes.
- **It does not show physical validation.** No run of this project is validated. The lift and drag it gives are a computed
  trend. See the [limitations](known-limitations.md#engineering).
- **The recorded session uses no live model.** One page explains the OpenAI route. It rests on the
  [record of 30 December 2026](copilot-smoke-test.md#m166-result-on-30-december-2026): the operator sent one request, and the
  sender accepted the 5° suggestion of `gpt-5.4-mini-2026-03-17`. That covers one suggestion of one parameter. A live
  refusal and a live explanation of evidence were not tested, and no further request is authorised. An unavailable
  assistant is not shown.
- **Three questions stay apart.** Both runs met the criteria for iterative convergence. There is one usable mesh, so mesh
  independence is not shown, and there is no comparison with an experiment. Domain size, near-wall resolution and
  transition are open too.
- **The remark about the 5° field describes the picture**, and is no general rule. In the published values the lowest
  pressure on the surface is at x/c = 0.009, and the fastest of the samples taken 7 mm from the surface at x/c = 0.038, both on
  the upper side. They are not at the same point.

The opening shows the archived picture of the speed, enlarged, with a panel over part of its lower half. The
label, the caption, the pointer, the border, the title pages and the frame around the terminal text are the video's. The
text of the terminal is what the command printed.

## Make it again

You need the image of `scripts/build.sh openfoam`, and the browser image that the script names if it is missing. Commit or
put away your changes first. Otherwise the plan in the video says that files differ from the commit, and `source.txt` lists
them with their hashes. Choose an existing directory outside any Git repository:

```bash
mkdir -p ~/workbench-demos
scripts/test-browser.sh demo ~/workbench-demos
```

It takes about 15 minutes, of which 4 and a half are the playback at normal speed. Leave the computer alone meanwhile: a frame that the
player drops because of other work fails the recording. The script does this:

1. Builds the API, the workbench and the stub under a name of its own, and checks that the stub is one. Your own
   installation and its database are not touched.
2. Compares the times and captions with the table below, and stops before filming if one is missing, extra, changed or in
   another place.
3. Imports the archived results, and checks the numbers in the captions against the API, and the figures and data files of both
   runs against their published hashes. Checks the remark about the 5° field against the published data, and the page about the
   live request against its record. Nothing is sent.
4. Films the storyboard, and encodes it with the encoder in the browser image. A caption of more than two lines or a title
   page that is cut off stops it.
5. Checks that the assistant asked nobody and saved nothing, that the page sent only six changes, and that nothing was
   claimed, launched or recorded as a run.
6. Plays the file to its end in Chromium at normal speed. It checks the length, the size, that every
   written frame is decoded and none is dropped, and that there is no sound. Then Chromium reads `captions.vtt`, which has to
   have the same texts and times.
7. Copies the result to a new directory in the one you chose, and removes everything else that it made, except its
   observations and a copy of the video in `evidence/`, which Git ignores.

| File | Contents |
|---|---|
| `workbench-demo.webm` | The video: VP9, 1440 x 1080, 15 frames a second, no sound track |
| `captions.vtt` | The captions as text, for a player or a screen reader. They are already in the picture |
| `contact-sheet.webp` | The end of each scene, taken from the video |
| `storyboard.md`, `cards.md` | The rows of the two tables below |
| `demo.txt`, `demo.json` | The checks, and the measurements of the playback |
| `source.txt` | The commit, its tree, changed files with their hashes, and the browser image |
| `SHA256SUMS` | The hash of each file. Check them with `sha256sum --check SHA256SUMS` |

The file was played in Chromium only. The hash differs from one recording to the next, because the IDs and times of
the made-up records do.

## Storyboard and transcript

| Time | Scene | Label | Caption |
|---|---|---|---|
| 0:00–0:07 | The question | Real, archived | Computed flow speed around a NACA 0012 aerofoil at 5°: an archived numerical result, not a measurement. |
| 0:07–0:16 | The computed answer | Real, archived | These are archived numerical results. Next: how the workflow controls an attempt, then the evidence behind these values. |
| 0:16–0:24 | Configuration | Real, archived | The archived 5° case: 30 m/s, 1 m chord, Reynolds number 2,000,000, with lift and drag axes aligned to the freestream. |
| 0:24–0:34 | Assumptions | Real, archived | Assumptions are stated: steady, two-dimensional, fully turbulent flow, with the k-omega SST model and wall functions. Transition is not modelled. |
| 0:34–0:43 | Part 1 | Isolated stub | Now a synthetic demonstration of the workflow. A stub replaces the solver, so nothing in this part is a flow result. |
| 0:43–0:54 | Suggestion from words | Offline assistance | The optional offline assistant reads written values with a fixed grammar. No AI model is asked, and nothing leaves the page. |
| 0:54–1:04 | Review and transfer | Offline assistance | The suggestion is unvalidated. A person compares it with the request and puts it in the form. That saves and checks nothing. |
| 1:04–1:18 | Live model, verified separately | Separate record | A separate, optional route, not used in this recording: a live OpenAI model proposes the values. The checks and approvals stay the same. |
| 1:18–1:27 | Draft | Isolated stub | Saving the draft is a separate, explicit step. The original request is kept word for word, for the record. |
| 1:27–1:36 | Review of the configuration | Isolated stub | The API checks the draft. The review has all values, reference values, assumptions, warnings and complete hashes. |
| 1:36–1:45 | Decision 1: configuration | Isolated stub | First decision, for a person: confirm the complete hash, then approve the configuration. This does not permit a solver run. |
| 1:45–1:54 | Plan of one attempt | Isolated stub | Meshing and planning ran at a terminal. The plan fixes mesh, inputs and image by hash, and says that the result will be synthetic. |
| 1:54–2:02 | Decision 2: plan | Isolated stub | Second decision, for a person: authorise exactly this plan, for one attempt. This starts nothing. |
| 2:02–2:11 | The terminal boundary | Isolated stub | The attempt is queued. The page shows the command for the terminal. It cannot run it, and cannot give the approval typed there. |
| 2:11–2:20 | Decision 3: typed by a person | Isolated stub | The third approval is typed by a person at a terminal. Nobody is there in this recording, so the worker refuses and starts nothing. |
| 2:20–2:29 | Part 2 | Real, archived | From here everything is a real, archived solver result. It has no connection with the attempt in part 1. |
| 2:29–2:38 | Separate statements | Real, archived | Origin, execution, numerical convergence and physical validation are separate statements. No run is physically validated. |
| 2:38–2:47 | Provenance | Real, archived | Every file of the run is recorded with its hash and its origin. The API checks a file against its hash before each download. |
| 2:47–2:55 | Residuals at 5° | Real, archived | Residual history of the 5° run. The convergence criteria apply to the final window of 100 iterations. |
| 2:55–3:04 | Force histories at 5° | Real, archived | Lift and drag histories of the same run, then drag over the final window. The scale there is much finer. |
| 3:04–3:13 | Criteria | Real, archived | Each limit stands beside the recorded value. Meeting them shows that the iterations settled, not that the result is accurate. |
| 3:13–3:21 | Pressure at 5° | Real, archived | Computed kinematic pressure at 5°. In this field the lowest values appear near the leading edge, on the upper surface. |
| 3:21–3:30 | Velocity at 5° | Real, archived | Speed, then vectors. In this computed 5° field, the highest speeds and the lowest pressures both appear near the upper leading edge. |
| 3:30–3:41 | Compare 0° and 5° | Real, archived | The computed lift coefficient rises from approximately zero to 0.527, and drag by 32.14%. The API decided that both runs can be compared. |
| 3:41–3:50 | Both runs side by side | Real, archived | Histories share their axes. The fields stand side by side, each with its own colour scale. At 0° the computed pressure is symmetric. |
| 3:50–3:59 | Withheld | Real, archived | The archived failed run against 5°: withheld. Every reason is listed, and no coefficient, difference or chart is shown. |
| 3:59–4:10 | Near-wall limitation at 5° | Real, archived | Limitation at 5°: at the suction peak y+ is about 3.4, below the guide of 30 for the wall functions. The effect on lift and drag is unknown. |
| 4:10–4:18 | Outstanding validation | Real, archived | Still open: mesh independence, a comparison with experiment, and the effect of assuming fully turbulent flow. |
| 4:18–4:31 | The answer | Real, archived | Numerical convergence, mesh independence and physical validation are separate questions. Only the first is answered here. |

The title pages and the terminal also say this. A slash separates paragraphs, and `ID` stands for that of the attempt.

| Scene | Text |
|---|---|
| The question | What happens to lift and drag when the angle of attack increases from 0° to 5° at 30 m/s? |
| The computed answer | What happens to lift and drag when the angle of attack increases from 0° to 5° at 30 m/s? / Lift coefficient Cl: ≈0 → 0.527 / Drag coefficient Cd: 0.00881 → 0.01164 (+32.14%) |
| Part 1 | Part 1: from words to a queued attempt / The project, the decisions and the attempt are made up for this recording. A script makes the clicks that are a person's in real use. / The mesh is real. No flow is solved. |
| Live model, verified separately | From natural language to checked parameters / Natural language: “Set the angle of attack to 5 degrees.” / OpenAI model proposes a structured parameter: angle of attack, 5° / Deterministic validation checks the proposed value / A person reviews and decides / The model cannot authorise or execute simulations. / One genuine OpenAI request was verified on 30 December 2026. |
| Decision 3: typed by a person | Terminal, recorded output. No keyboard is connected. / $ scripts/worker.sh run ID / Interactive approval required. Run this from a terminal. / exit 1 |
| Part 2 | Part 2: archived results of the real solver / OpenFOAM v1912 solved both angles on 23 December 2026. The workbench imported these runs and only reads them. / They are not the outcome of the attempt that was just queued. That one never ran. |
| The answer | Computed aerodynamic response / Cl: ≈0 → 0.527 / Cd: 0.00881 → 0.01164 (+32.14%) / Both simulations converged. / Physical accuracy remains unverified. / Next engineering step: mesh sensitivity and experimental validation. |

To show the step that is missing here, a person can do the [demonstration with a stub](execution-demo.md) and type the
approval.

## Changing it

The scenes, their lengths and captions are in `frontend/tests/browser/demo.ts`, and the camera is in `film.ts` beside it. Change the
tables above with them. The script refuses a video shorter than 225 or longer than 300 seconds, and a caption that needs
more than 15 characters a second to read or more than two lines.
