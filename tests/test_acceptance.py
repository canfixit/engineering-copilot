# SPDX-License-Identifier: Apache-2.0
"""The manual acceptance procedure cannot act on a missing, stale or wrong identifier.

The helpers are taken from the document and run in an interactive shell, as when pasted.
curl, docker and scripts/worker.sh are fakes. Nothing here reaches an API or a solver.
"""

import json
import os
import re
import subprocess
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs"
TEXT = (DOCS / "solver-acceptance.md").read_text()
BLOCKS = re.findall(r"^```bash\n(.*?)^```", TEXT, re.M | re.S)
HELPERS = next(block for block in BLOCKS if block.startswith("# Acceptance helpers"))
STEPS = [block for block in BLOCKS if block is not HELPERS]


def step(text):
    """The one documented block that contains this text."""
    (block,) = [block for block in STEPS if text in block]
    return block


def uid(number):
    return f"{number:08x}-0000-4000-8000-000000000000"


# Replies come from the file replies/<METHOD> <path with _ for />: a status line, then a body.
CURL = """#!/bin/bash
method=GET; url=
for word in "$@"; do
    case "$word" in POST) method=POST;; http://*) url=${word#http://api:8000/api/v1/};; esac
done
echo "$method $url ${*: -1}" >> "$LOG"
file="$REPLIES/$method ${url//\\//_}"
[[ -f "$file" ]] || { echo 'curl: (7) connection refused' >&2; exit 7; }
tail -n +2 "$file"; printf '\\n%s' "$(head -n 1 "$file")"
"""
DOCKER = """#!/bin/bash
[[ "$1 $2" == "compose port" ]] && { echo api:8000; exit; }
[[ "$1 $2 $3 $4 $5" == "compose exec -T api python" ]] || exit 9
shift 5; exec python3 "$@"
"""
WORKER = """#!/bin/bash
echo "worker $# $*" >> "$LOG"
"""


class Procedure(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.dir = Path(temporary.name)
        (self.dir / "replies").mkdir()
        for name, text in (("bin/curl", CURL), ("bin/docker", DOCKER), ("scripts/worker.sh", WORKER)):
            path = self.dir / name
            path.parent.mkdir(exist_ok=True)
            path.write_text(text)

    def reply(self, request, body, status=200):
        body = body if isinstance(body, str) else json.dumps(body)
        (self.dir / "replies" / request.replace("/", "_")).write_text(f"{status}\n{body}")

    def paste(self, *blocks):
        """Paste into one interactive terminal. Returns what it shows, and what was called."""
        log = self.dir / "log"
        log.write_text("")
        environment = {
            "HOME": str(self.dir),
            "PATH": os.environ["PATH"],
            "LOG": str(log),
            "REPLIES": str(self.dir / "replies"),
            "PS1": "",
            "PS2": "",
        }
        # Functions, because the sandbox allows no executable files in /tmp.
        fakes = "\n".join(
            f'{name}() {{ bash "{self.dir}/{path}" "$@"; }}'
            for name, path in {
                "curl": "bin/curl", "docker": "bin/docker", "scripts/worker.sh": "scripts/worker.sh",
            }.items()
        )  # fmt: skip
        done = subprocess.run(
            ["bash", "--norc", "--noprofile", "--noediting", "-i"],
            input="\n".join([fakes, HELPERS, *blocks, "echo still open", ""]),
            capture_output=True, text=True, cwd=self.dir, env=environment, timeout=60,
        )  # fmt: skip
        self.assertIn("still open", done.stdout, done.stderr)
        return done.stdout + done.stderr, log.read_text()

    def accepted(self, **changes):
        """Replies for a correct 5 degree execution, except for the given changes."""
        value = {
            "case": uid(1), "proposal": uid(2), "execution": uid(3), "config": "c" * 64,
            "angle": 5, "status": "AWAITING_EXECUTION_APPROVAL", "decided": "APPROVED",
        }  # fmt: skip
        known = "".join(f"keep {k}5 {value[k]}\n" for k in ("case", "proposal", "config", "execution"))
        plan_proposal = changes.pop("plan_proposal", value["proposal"])
        value |= changes
        plan = {
            "execution_id": uid(3),
            "case": {"id": value["case"]},
            "configuration": {
                "proposal_id": plan_proposal,
                "sha256": value["config"],
                "angle_of_attack_deg": value["angle"],
            },
        }
        data = json.dumps(plan)
        digest = sha256(data.encode()).hexdigest()
        folder = self.dir / "evidence/executions" / uid(3)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "plan.json").write_text(data + value.get("edited", ""))
        self.reply(f"GET proposals/{uid(2)}", {
            "case_id": value["case"], "status": value["decided"],
            "decision": {"configuration_sha256": value["config"]},
            "proposed_revision": {"angle_of_attack_deg": float(value["angle"])},
        })  # fmt: skip
        self.reply(f"GET executions/{uid(3)}", {
            "id": uid(3), "proposal_id": value["proposal"],
            "configuration_sha256": value["config"], "status": value["status"],
        })  # fmt: skip
        self.reply(f"GET executions/{uid(3)}/plan", {"plan": plan, "plan_sha256": digest})
        return known, digest

    def test_every_identifier_is_mandatory(self):
        demo = (DOCS / "execution-demo.md").read_text().split("## Approve a configuration")[1]
        for block in [*STEPS, *re.findall(r"^```bash\n(.*?)^```", demo, re.M | re.S)]:
            for name in re.findall(r"\$\{?(\w[^}\s\"/]*)", block):
                self.assertRegex(name, r"^\w+:\?$", block)
            for line in re.findall(r"scripts/worker\.sh (?:run|prepare).*", block):
                self.assertRegex(line, r'^scripts/worker\.sh \w+ "\$\{\w+:\?\}"$')

    def test_each_decision_stands_alone(self):
        for text, count in (("/approve", 2), ("/authorise", 2), ("scripts/worker.sh run", 2)):
            blocks = [block for block in STEPS if text in block]
            self.assertEqual(len(blocks), count)
            for block in blocks:
                self.assertEqual(len(block.strip().splitlines()), 1)
                before = TEXT[: TEXT.index(f"```bash\n{block}")]
                self.assertIn("**Decision", before[before.rindex("```") :])
        for decision in ("/approve", "/authorise", "worker.sh"):
            self.assertNotIn(decision, HELPERS)
        self.assertNotRegex(TEXT, r"(echo|printf|yes)\b.*RUN [05]")

    def test_nothing_runs_without_identifiers(self):
        """In a new terminal, no step sends a request about a case or calls the worker."""
        steps = [b for b in STEPS if ":?" in b and "assess.sh" not in b and "grep" not in b]
        shown, calls = self.paste(*steps)
        self.assertIn("execution0: parameter null or not set", shown)
        # Only step 4 starts from nothing: it creates the project.
        requests = [call.split()[:2] for call in calls.splitlines()]
        self.assertEqual(requests, [["POST", "projects"], ["GET", "templates"]])

    def test_failed_request_clears_the_identifier(self):
        failures = {
            "HTTP 409": ({"error": {"code": "execution_exists", "message": "Unfinished."}}, 409),
            "HTTP 500": ("<html>proxy error</html>", 500),
            "is not JSON": ("<html>", 200),
            "has no id": ({"items": []}, 200),
            "no reply to read": ("", 200),
            "no value for execution0": ({"id": None}, 200),
        }
        old = f"keep proposal0 {uid(2)}\nkeep execution0 {uid(3)}\nkeep plan0 {'a' * 64}\nkeep run0 {uid(4)}\n"
        request = step("keep execution0").splitlines()[0]
        run = step('worker.sh run "${execution0')
        for message, (body, status) in failures.items():
            with self.subTest(message):
                self.reply("POST executions", body, status)
                shown, calls = self.paste(old, request, run, step("${plan0"), 'echo "run0=<$run0>"')
                self.assertIn(message, shown)
                self.assertIn("FAILED: no value for execution0", shown)
                self.assertIn("run0=<>", shown)
                self.assertNotIn("worker", calls)
                self.assertNotIn("authorise", calls)
                # Another terminal reads the file, and must not find the old one either.
                self.assertNotIn("worker", self.paste(run)[1])
        (self.dir / "replies/POST executions").unlink()
        shown, calls = self.paste(old, request, run)
        self.assertIn("FAILED: no answer from the API", shown)
        self.assertNotIn("worker", calls)

    def test_identifier_reaches_the_worker(self):
        self.reply("POST executions", {"id": uid(9)}, 201)
        request = step("keep execution0").splitlines()[0]
        run = step('worker.sh run "${execution0')
        _, calls = self.paste(f"keep proposal0 {uid(2)}", request, run)
        self.assertIn(f"worker 2 run {uid(9)}\n", calls)
        _, calls = self.paste(run)  # In another terminal.
        self.assertEqual(calls, f"worker 2 run {uid(9)}\n")

    def test_new_value_clears_only_what_was_made_from_the_old_one(self):
        shown, _ = self.paste(
            f"keep execution0 {uid(1)}\nkeep run0 {uid(2)}\nkeep execution5 {uid(3)}\n"
            f"keep execution0 {uid(1)}\n" + 'echo "same=<$run0>"\n'
            f"keep execution0 {uid(4)}\n" + 'echo "new=<$run0> other=<$execution5>"'
        )
        self.assertIn(f"same=<{uid(2)}>", shown)
        self.assertIn(f"new=<> other=<{uid(3)}>", shown)

    def test_check_accepts_the_intended_execution(self):
        known, digest = self.accepted()
        self.reply(f"POST executions/{uid(3)}/authorise", {"status": "AUTHORISED"})
        shown, calls = self.paste(known, "check 5", step("${plan5"))
        self.assertNotRegex(shown, "WRONG|FAILED")
        self.assertIn(f"plan5={digest}", shown)
        self.assertIn(f'authorise {{"plan_sha256": "{digest}"', calls)

    def test_check_refuses_another_execution(self):
        wrong = {
            "case": uid(7), "proposal": uid(7), "plan_proposal": uid(7), "config": "d" * 64,
            "angle": 0, "status": "QUEUED", "decided": "REJECTED", "edited": " ",
        }  # fmt: skip
        for name, value in wrong.items():
            with self.subTest(name):
                known, _ = self.accepted(**{name: value})
                stale = f"keep plan5 {'a' * 64}"
                shown, calls = self.paste(known, stale, "check 5", step("${plan5"))
                self.assertIn("WRONG", shown)
                self.assertIn("plan5: parameter null or not set", shown)
                self.assertNotIn("authorise", calls)

    def test_check_refuses_unreadable_records(self):
        for missing in (f"proposals_{uid(2)}", f"executions_{uid(3)}", f"executions_{uid(3)}_plan"):
            with self.subTest(missing):
                known, _ = self.accepted()
                (self.dir / "replies" / f"GET {missing}").unlink()
                shown, calls = self.paste(known, "check 5", step("${plan5"))
                self.assertIn("FAILED: do not authorise", shown)
                self.assertNotIn("authorise", calls)

    def test_evidence_needs_the_complete_list(self):
        folder = self.dir / "evidence/executions" / uid(3)
        folder.mkdir(parents=True)
        (folder / "log").write_text("x")
        item = {"name": "log", "sha256": sha256(b"x").hexdigest()}
        first, second = (f"GET executions/{uid(3)}/artifacts?limit=100{p}" for p in ("", "&offset=100"))
        self.reply(first, {"items": [item], "total": 2})
        check = f"intact {uid(3)}"
        self.assertNotIn("intact:", self.paste(check)[0])  # The second page fails.
        self.reply(first, {"items": [item], "total": 1})
        self.reply(second, {"items": [], "total": 1})
        self.assertIn("intact:", self.paste(check)[0])
        self.reply(first, {"items": [item], "total": 2})
        self.assertNotIn("intact:", self.paste(check)[0])  # One file is missing from it.
        self.reply(first, {"items": [item], "total": 1})
        (folder / "log").write_text("y")
        self.assertNotIn("intact:", self.paste(check)[0])


if __name__ == "__main__":
    unittest.main()
