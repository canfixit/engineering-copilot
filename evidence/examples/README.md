# Example run evidence

Extracts from the original solver runs of 23 December 2026. Full runs stay out of
Git because of their size.

| Directory | What happened |
|---|---|
| `failed-boundary-condition` | Approved 0° run. The solver stopped while reading `0/p` because the farfield `freestreamPressure` condition had no `freestreamValue`. Exit code 1, results withheld. Complete log. |
| `successful-aoa5` | Approved 5° run, 2,000 iterations, exit code 0. The log is an excerpt with the omission marked. |
| `awaiting-approval` | A 5° case that passed input verification and reached the approval prompt. No approval was given, so no solver log or exit record exists. |

Files are unmodified apart from the marked excerpt. `/work` is the path inside the
container. `approval.json` holds the approved phrase, the time, the command and
the hash of the input manifest that was on screen.
