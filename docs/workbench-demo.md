# Demonstration of the workbench

A silent, captioned video of 2 minutes and 54 seconds, made from what Chromium shows of the
[workbench](workbench.md). It goes from the archived results of the real solver, NACA 0012 at 30 m/s and 0° and 5°,
to an attempt that waits for a person at a terminal.

The video is not in this repository. A script makes it again, and this page has everything it says.

## What it is, and what it is not

- **Part 1 shows real results.** They are the [archived runs](../results/baseline/provenance/provenance.json) of OpenFOAM v1912,
  imported into a temporary database and only read. The label at the top is green.
- **Part 2 shows an isolated stub.** The project, the decisions and the attempt are made up. A
  [stub](execution-demo.md) stands in for the solver, and **no CFD is run**. The label is striped and yellow, and a
  yellow border surrounds the page.
- **A script moves the pointer and clicks.** In use, the decisions are a person's. Nothing types the approval at the terminal,
  not even for the stub. The worker is started without a terminal, refuses, and the attempt stays queued.
- **It is not a recording in real time.** Every picture of the workbench is a real screen, but waiting for the page, the mesh
  and the plan is cut out. The speed says nothing about how long a step takes.
- **It does not show physical validation.** No run of this project is validated.

The label, the caption, the pointer, the border, the title pages and the frame around the terminal text are the video's. The
text of the terminal is what the command printed.

## Make it again

You need the image of `scripts/build.sh openfoam`, and the browser image that the script names if it is missing. Commit or
put away your changes first. Otherwise the plan in the video says that files differ from the commit. Choose an existing
directory outside any Git repository:

```bash
mkdir -p ~/workbench-demos
scripts/test-browser.sh demo ~/workbench-demos
```

It takes about 10 minutes, and does this:

1. Builds the API, the workbench and the stub under a name of its own, and checks that the stub is one. Your own
   installation and its database are not touched.
2. Imports the archived results, films the storyboard below, and encodes it with the encoder in the browser image.
3. Checks that the page sent only six changes, and that nothing was claimed, launched or recorded as a run.
4. Plays the file to its end in Chromium at normal speed. It checks the length, the size, that every
   written frame is decoded and none is dropped, and that there is no sound.
5. Compares the times and captions with the table below, and stops if one differs.
6. Copies the result to a new directory in the one you chose, and removes everything else that it made, except its
   observations in `evidence/`.

| File | Contents |
|---|---|
| `workbench-demo.webm` | The video: VP9, 1440 x 1080, 15 frames a second, no sound track |
| `captions.vtt` | The captions as text, for a player or a screen reader. They are already in the picture |
| `contact-sheet.webp` | The end of each scene, taken from the video |
| `storyboard.md` | The rows of the table below |
| `demo.txt`, `demo.json` | The checks, and the measurements of the playback |
| `source.txt` | The commit, its tree, changed files and the browser image |
| `SHA256SUMS` | The hash of each file. Check them with `sha256sum --check SHA256SUMS` |

The file was played in Chromium only. The hash differs from one recording to the next, because the IDs and times of
the made-up records do.

## Storyboard and transcript

| Time | Scene | Label | Caption |
|---|---|---|---|
| 0:00–0:07 | Start | None | Real Chromium screens of an isolated installation. A script moves the pointer and clicks. Waits are cut. |
| 0:07–0:15 | Inspect 5° | Real, archived | The archived 5° run: 30 m/s, 1 m chord, Reynolds number 2,000,000. Units and axes are stated. |
| 0:15–0:23 | Separate statements | Real, archived | Origin, execution, numerical convergence and physical validation are separate statements. No run is physically validated. |
| 0:23–0:30 | Pressure at 5° | Real, archived | Recorded kinematic pressure at 5°. The pressure is lowest over the nose, on the upper surface. |
| 0:30–0:36 | Pressure at 0° | Real, archived | At 0° the field is symmetric, and the recorded lift coefficient is zero within 1e-05. |
| 0:36–0:45 | Convergence at 5° | Real, archived | Residuals and force histories of the 5° run. The criteria apply to the final window of 100 iterations. |
| 0:45–0:53 | Criteria | Real, archived | Each limit stands beside the recorded value. Meeting them shows that the iterations settled, not that the result is accurate. |
| 0:53–1:04 | Near-wall limitation at 5° | Real, archived | Limitation at 5°: at the suction peak y+ is about 3.4, below the guide of 30 for the wall functions. The effect on lift and drag is unknown. |
| 1:04–1:13 | Compare 0° and 5° | Real, archived | The API decides that both runs can be compared, and calculates the differences. Zero lift at 0° gives no relative value. |
| 1:13–1:21 | Both runs on the same axes | Real, archived | Histories and surface pressure share their axes. The recorded fields stand side by side, each with its own colour scale. |
| 1:21–1:29 | Withheld | Real, archived | The archived failed run against 5°: withheld. Every reason is listed, and no coefficient, difference or chart is shown. |
| 1:29–1:36 | Part 2 | Isolated stub | From here a stub replaces the solver, and the database is temporary. Nothing that follows is a flow result. |
| 1:36–1:48 | Structured proposal | Isolated stub | A proposal has only values and units that the template supports. The original request is kept word for word, and nothing interprets it. |
| 1:48–1:56 | Review of the configuration | Isolated stub | The API checks the draft. The review has all values, reference values, assumptions, warnings and complete hashes. |
| 1:56–2:05 | Decision 1: configuration | Isolated stub | First decision, for a person: confirm the complete hash, then approve the configuration. This does not permit a solver run. |
| 2:05–2:14 | Plan of one attempt | Isolated stub | Meshing and planning ran at a terminal. The plan fixes mesh, inputs and image by hash, and says that the result will be synthetic. |
| 2:14–2:22 | Decision 2: plan | Isolated stub | Second decision, for a person: authorise exactly this plan, for one attempt. This starts nothing. |
| 2:22–2:30 | The terminal boundary | Isolated stub | The attempt is queued. The page shows the command for the terminal. It cannot run it, and cannot give the approval typed there. |
| 2:30–2:39 | Decision 3: typed by a person | Isolated stub | The third approval is typed by a person at a terminal. Nobody is there in this recording, so the worker refuses and starts nothing. |
| 2:39–2:48 | Evidence of the real 5° run | Real, archived | Back to the real 5° run: its files with their hashes, and where they came from. A file that changed is not shown. |
| 2:48–2:54 | End | None | Converged is not validated. In use, a person makes every decision. |

The title pages also say:

| Scene | Text |
|---|---|
| Start | NACA 0012 at 30 m/s, 0° and 5°. Part 1: archived results of the real OpenFOAM solver. Part 2: proposing and deciding a new attempt, with a stub in place of the solver. |
| Part 2 | Isolated stub. The project, the decisions and the attempt are made up for this recording. A script makes the clicks that are a person's in real use. The mesh is real. No flow is solved. |
| Decision 3 | Terminal, recorded output. No keyboard is connected. `scripts/worker.sh run <id>`: Interactive approval required. Run this from a terminal. exit 1 |
| End | What stays open. Accuracy against measurements. Independence of the mesh. The low y+ at the suction peak. Procedure and transcript: docs/workbench-demo.md |

To show the step that is missing here, a person can do the [demonstration with a stub](execution-demo.md) and type the
approval.

## Changing it

The scenes, their lengths and captions are in `frontend/tests/browser/demo.ts`, and the camera is in `film.ts` beside it. Change the table
above with them. The script refuses a video shorter than 120 or longer than 180 seconds, and a caption that needs more than
17 characters a second to read or more than two lines.
