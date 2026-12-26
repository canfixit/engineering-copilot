# SPDX-License-Identifier: Apache-2.0
"""scripts/compare-executions.sh against a scripted API. No solver, database or real delay.

docker and sleep are shell functions: one runs the Python part here, the other only moves
the script's clock. The API listens on port 8000 of the test container, which has no network.
"""

import json
import os
import signal
import subprocess
import sys
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/compare-executions.sh"
A, B = "aaaaaaaa-0000-4000-8000-000000000000", "bbbbbbbb-0000-4000-8000-000000000000"
RUNS = {A: "aaaaaaaa-1111-4000-8000-000000000000", B: "bbbbbbbb-1111-4000-8000-000000000000"}
FAKES = r"""
docker() {
    [[ "$*" == "compose exec -T api python - "* ]] || return 9
    shift 5; "$PYTHON" "$@"
}
sleep() { echo "slept $1"; SECONDS=$((SECONDS + $1)); }
"""
COMPARED = {
    "status": "compared",
    "reasons": [],
    "differences": {
        "cl": {"reference": 0.0, "other": 0.52, "absolute_difference": 0.52,
               "relative_difference": None, "relative_difference_note": "Not reported."},
        "cd": {"reference": 0.008, "other": 0.012, "absolute_difference": 0.004,
               "relative_difference": 0.5, "relative_difference_note": None},
    },
    "warnings": [{"warning": {"code": "x", "message": "Mesh independence is unverified."}, "run_ids": []}],
}  # fmt: skip


def execution(name, status, **values):
    run = RUNS[name] if status == "COMPLETED" else None
    return {"id": name, "status": status, "status_detail": None, "run_id": run} | values


class Api(BaseHTTPRequestHandler):
    def answer(self):
        server = self.server
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        server.requests.append((self.command, self.path, json.loads(body) if body else None))
        if self.command == "POST":
            status, reply = server.comparison
        else:
            # The last entry repeats, so a list is the history that successive looks see.
            history = server.executions[self.path.rsplit("/", 1)[1]]
            status, reply = history.pop(0) if len(history) > 1 else history[0]
        data = reply.encode() if isinstance(reply, str) else json.dumps(reply).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = answer

    def log_message(self, *_):
        pass


class CompareExecutions(unittest.TestCase):
    def setUp(self):
        self.api = ThreadingHTTPServer(("127.0.0.1", 8000), Api)
        self.addCleanup(self.api.server_close)
        self.addCleanup(self.api.shutdown)
        self.api.comparison = (200, COMPARED)
        self.api.requests = []
        threading.Thread(target=self.api.serve_forever, args=(0.01,), daemon=True).start()

    def states(self, first, second):
        """The history of each execution: statuses, or complete replies."""
        self.api.executions = {
            name: [(200, execution(name, s)) if isinstance(s, str) else s for s in history]
            for name, history in ((A, first), (B, second))
        }

    def command(self, *options, fakes=FAKES):
        names = " ".join(name for name in ("docker", "sleep") if f"{name}()" in fakes)
        shell = f'{fakes}\nexport -f {names}\nexec bash "{SCRIPT}" "$@"'
        return ["bash", "-c", shell, "test", *options]

    def compare(self, *options, ids=(A, B)):
        done = subprocess.run(
            self.command(*options, *ids), capture_output=True, text=True, timeout=60,
            env=os.environ | {"PYTHON": sys.executable},
        )  # fmt: skip
        return done.returncode, done.stdout, done.stdout + done.stderr

    def assertNoComparison(self, shown):
        self.assertFalse([r for r in self.api.requests if r[0] == "POST"], "a comparison was requested")
        self.assertNotRegex(shown, r"C[ld]:|compared")

    def test_completed(self):
        self.states(["COMPLETED"], ["COMPLETED"])
        for options in ((), ("--wait",)):
            self.api.requests.clear()
            code, shown, _ = self.compare(*options)
            self.assertEqual(code, 0)
            self.assertIn(f"Execution {A}: COMPLETED\nExecution {B}: COMPLETED\n", shown)
            self.assertIn("Cl: reference 0, other 0.52, difference 0.52 (Not reported.)", shown)
            self.assertIn("Cd: reference 0.008, other 0.012, difference 0.004 (+50.00%)", shown)
            self.assertIn("Warning: Mesh independence is unverified.", shown)
            self.assertIn("not physical validation", shown)
            self.assertNotIn("slept", shown)
            body = {"reference_run_id": RUNS[A], "other_run_id": RUNS[B]}
            self.assertEqual(self.api.requests[-1], ("POST", "/api/v1/comparisons", body))

    def test_pending_returns_at_once(self):
        for status in ("PREPARING", "AWAITING_EXECUTION_APPROVAL", "AUTHORISED", "QUEUED",
                       "CLAIMED", "LAUNCHING", "RUNNING"):  # fmt: skip
            swapped = [([status], ["COMPLETED"])] if status == "RUNNING" else []
            for states in [(["COMPLETED"], [status]), *swapped]:
                with self.subTest(states):
                    self.states(*states)
                    code, shown, everything = self.compare()
                    self.assertEqual(code, 3)
                    self.assertIn(f": {status}\n", shown)
                    self.assertIn(": COMPLETED\n", shown)
                    self.assertIn("both executions must be COMPLETED", shown)
                    self.assertNotIn("slept", shown)
                    self.assertNoComparison(everything)

    def test_waits_until_both_are_completed(self):
        self.states(["RUNNING", "COMPLETED"], ["QUEUED", "RUNNING", "RUNNING", "COMPLETED"])
        code, shown, _ = self.compare("--wait")
        self.assertEqual(code, 0)
        self.assertEqual(shown.count("slept 5\n"), 3)
        self.assertEqual(shown.count(f"{B}: RUNNING"), 1, "shows changes only")
        self.assertEqual([r[0] for r in self.api.requests], ["GET"] * 8 + ["POST"])

    def test_stops_when_one_ends_without_a_result(self):
        for status, both in ("FAILED", True), ("CANCELLED", True), ("REJECTED", False):
            ended = (200, execution(B, status, status_detail={"code": "why", "message": None}))
            for options, slept in [((), 0), (("--wait",), 1)][: 1 + both]:
                with self.subTest(status=status, options=options):
                    # The other one still runs, and is not waited for.
                    self.states(["RUNNING"], ["RUNNING", ended] if slept else [ended])
                    code, shown, everything = self.compare(*options)
                    self.assertEqual(code, 4)
                    self.assertIn(f"Execution {B}: {status} (why)", shown)
                    self.assertEqual(shown.count("slept"), slept)
                    self.assertNoComparison(everything)

    def test_every_final_state_is_known(self):
        sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "scripts")]
        self.addCleanup(lambda: sys.path.__delitem__(slice(0, 2)))
        import compare_executions
        from app.domain.states import FINISHED

        self.assertEqual({*compare_executions.ENDED, "COMPLETED"}, set(FINISHED))

    def test_timeout(self):
        self.states(["COMPLETED"], ["RUNNING"])
        code, shown, everything = self.compare("--wait", "--timeout", "12")
        self.assertEqual(code, 3)
        slept = [int(line.split()[1]) for line in shown.splitlines() if "slept" in line]
        self.assertEqual(slept[0], 5)
        # The looks themselves take a moment too, and the last pause is cut to fit.
        self.assertTrue(8 <= sum(slept) <= 12 and max(slept) == 5, slept)
        self.assertIn("Not finished after 12 seconds", everything)
        self.assertNoComparison(everything)

    def test_withheld_shows_reasons_and_no_coefficients(self):
        # An unconverged and a synthetic run. The values would be a fault of the API.
        reasons = [
            "other run: numerical convergence is not_converged",
            "other run: the result is synthetic test data, not CFD",
        ]
        self.api.comparison = (200, COMPARED | {"status": "withheld", "reasons": reasons})
        self.states(["COMPLETED"], ["COMPLETED"])
        code, shown, everything = self.compare()
        self.assertEqual(code, 5)
        self.assertIn("Comparison: withheld", shown)
        for reason in reasons:
            self.assertIn(f"- {reason}", shown)
        self.assertNotRegex(everything, r"0\.52|0\.008|0\.012|0\.004|C[ld]:")

    def test_completed_without_a_valid_run_id(self):
        for value in (None, "", "null", 7):
            with self.subTest(value=value):
                self.states(["COMPLETED"], [(200, execution(B, "COMPLETED", run_id=value))])
                code, _, everything = self.compare("--wait")
                self.assertEqual(code, 1)
                self.assertIn("without a valid run ID", everything)
                self.assertNoComparison(everything)

    def test_api_errors(self):
        missing = {"error": {"code": "not_found", "message": "Execution not found.", "details": []}}
        for reply, message in {
            (404, json.dumps(missing)): "HTTP 404 from the API: Execution not found.",
            (500, "<html>"): "HTTP 500",
            (200, "<html>"): "not JSON",
            (200, "[]"): "unexpected form",
            (200, json.dumps(execution(A, "COMPLETED"))): "does not describe",
        }.items():
            with self.subTest(message):
                self.states(["COMPLETED"], [reply])
                code, _, everything = self.compare("--wait")
                self.assertEqual(code, 1)
                self.assertIn(message, everything)
                self.assertIn("No comparison was made", everything)
                self.assertNoComparison(everything)
        self.states(["COMPLETED"], ["COMPLETED"])
        for reply in ((503, missing), (200, {"status": "compared", "reasons": []}), (200, {})):
            self.api.comparison = reply
            code, _, everything = self.compare()
            self.assertEqual(code, 1)
            self.assertNotRegex(everything, r"C[ld]:")

    def test_api_not_running(self):
        for fake, message in ((FAKES.replace('"$PYTHON" "$@"', "return 1"), "No comparison was made"),
                              (FAKES, "no answer from the API")):  # fmt: skip
            self.api.shutdown()
            self.api.server_close()
            done = subprocess.run(
                self.command("--wait", A, B, fakes=fake), capture_output=True, text=True, timeout=60,
                env=os.environ | {"PYTHON": sys.executable},
            )  # fmt: skip
            self.assertEqual(done.returncode, 1)
            self.assertIn(message, done.stderr)

    def test_missing_identifiers_and_wrong_options(self):
        for options, ids, message in (
            ((), (), "Two execution IDs are needed"),
            ((), (A,), "Two execution IDs are needed"),
            ((), (A, ""), "Two execution IDs are needed"),
            ((), (A, B, B), "Two execution IDs are needed"),
            ((), (A, "null"), "Not an execution ID: null"),
            ((), (A, A), "two different executions"),
            (("--timeout", "9"), (A, B), "--timeout needs --wait"),
            (("--wait", "--timeout", "0"), (A, B), "--timeout needs a whole number"),
            (("--wait", "--timeout"), (A, B), "--timeout needs a whole number"),
            (("--force",), (A, B), "Usage:"),
        ):
            with self.subTest(options=options, ids=ids):
                code, _, everything = self.compare(*options, ids=ids)
                self.assertEqual(code, 1)
                self.assertIn(message, everything)
        self.assertEqual(self.api.requests, [])

    def test_ctrl_c_stops_only_the_monitoring(self):
        self.states(["COMPLETED"], ["RUNNING"])
        real_sleep = FAKES[: FAKES.index("sleep()")]
        monitor = subprocess.Popen(
            self.command("--wait", A, B, fakes=real_sleep), stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, start_new_session=True,
            env=os.environ | {"PYTHON": sys.executable},
        )  # fmt: skip
        self.addCleanup(monitor.stdout.close)
        while "Waiting" not in monitor.stdout.readline():
            self.assertIsNone(monitor.poll())
        time.sleep(0.2)
        os.killpg(monitor.pid, signal.SIGINT)  # As the terminal does.
        self.assertEqual(monitor.wait(timeout=3), 130)
        self.assertIn("The executions are not affected", monitor.stdout.read())
        # It only ever read, so there is nothing it could have changed.
        self.assertEqual({r[0] for r in self.api.requests}, {"GET"})


if __name__ == "__main__":
    unittest.main()
