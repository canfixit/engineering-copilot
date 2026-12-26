# SPDX-License-Identifier: Apache-2.0
"""Look once at two executions, and compare their runs only if both are ready.

scripts/compare-executions.sh pipes this into the API container, so it uses the standard
library only. It decides nothing about eligibility: the API applies those rules.
"""

import json
import sys
import urllib.error
import urllib.request
import uuid

API = "http://127.0.0.1:8000/api/v1"
ENDED = {"FAILED", "CANCELLED", "REJECTED"}  # Finished without a result to compare.
COMPARED, ERROR, UNFINISHED, NO_RESULT, WITHHELD = 0, 1, 3, 4, 5  # Exit codes.


def stop(code, message):
    print(message, file=sys.stderr if code == ERROR else sys.stdout)
    sys.exit(code)


def api(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(API + path, data, {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            reply = json.load(response)
    except urllib.error.HTTPError as error:
        text = error.read().decode(errors="replace")
        try:
            text = json.loads(text)["error"]["message"]
        except (ValueError, KeyError, TypeError):
            text = text[:300]
        stop(ERROR, f"FAILED: HTTP {error.code} from the API: {text}")
    except ValueError:
        stop(ERROR, "FAILED: the API's reply is not JSON.")
    except OSError as error:
        stop(ERROR, f"FAILED: no answer from the API: {error}")
    if not isinstance(reply, dict):
        stop(ERROR, "FAILED: the API's reply has an unexpected form.")
    return reply


def look(execution_id):
    found = api(f"/executions/{execution_id}")
    if found.get("id") != execution_id or not isinstance(found.get("status"), str):
        stop(ERROR, f"FAILED: the API's reply does not describe execution {execution_id}.")
    detail = (found["status"] != "COMPLETED" and found.get("status_detail")) or {}
    reason = ": ".join(str(detail[k]) for k in ("code", "message") if detail.get(k))
    print(f"Execution {execution_id}: {found['status']}{f' ({reason})' if reason else ''}")
    return found


def run_id(execution):
    try:
        return str(uuid.UUID(execution.get("run_id")))
    except (AttributeError, TypeError, ValueError):
        stop(ERROR, f"FAILED: execution {execution['id']} is COMPLETED without a valid run ID.")


def main(reference, other):
    executions = [look(reference), look(other)]
    states = {execution["status"] for execution in executions}
    if states & ENDED:
        stop(NO_RESULT, "No comparison: an execution ended without a result to compare.")
    if states != {"COMPLETED"}:
        stop(UNFINISHED, "No comparison yet: both executions must be COMPLETED.")
    runs = [run_id(execution) for execution in executions]

    result = api("/comparisons", {"reference_run_id": runs[0], "other_run_id": runs[1]})
    if result.get("status") == "withheld":
        # The reasons only. No lift or drag values, whatever else the reply contains.
        reasons = result.get("reasons") or ["The API gave no reason."]
        stop(WITHHELD, "\n".join(["Comparison: withheld", *(f"- {reason}" for reason in reasons)]))
    try:
        if result["status"] != "compared" or result["reasons"]:
            raise ValueError
        lines = ["Comparison: compared"]
        for name in ("cl", "cd"):
            change = result["differences"][name]
            values = [change[key] for key in ("reference", "other", "absolute_difference")]
            line = "{}: reference {:.7g}, other {:.7g}, difference {:.7g}".format(
                name.capitalize(), *values
            )
            relative = change["relative_difference"]
            note = change["relative_difference_note"]
            lines.append(line + (f" ({note})" if relative is None else f" ({relative:+.2%})"))
        for entry in result["warnings"]:
            lines.append(f"Warning: {entry['warning']['message']}")
    except (KeyError, TypeError, ValueError):
        stop(ERROR, "FAILED: the API's comparison is incomplete. Nothing is reported from it.")
    lines.append("Both runs converged numerically. That is not physical validation.")
    stop(COMPARED, "\n".join(lines))


if __name__ == "__main__":
    main(*sys.argv[1:])
