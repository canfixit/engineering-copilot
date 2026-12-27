# SPDX-License-Identifier: Apache-2.0
"""Refuse writes that a browser sends on behalf of another website.

A browser delivers a simple POST to localhost before it applies any cross-origin rule, so
the missing CORS headers only hide the reply. See docs/adr/0002-workbench-workflow.md.
A program that sends no browser headers is let through. This is not authentication.
"""

import re

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

from app.api.errors import body

READS = ("GET", "HEAD", "OPTIONS")
COMPARISON = "/api/v1/comparisons"  # A POST that stores nothing.
AUTHORITY = re.compile(r"(localhost|127\.0\.0\.1)(?::([1-9][0-9]{0,4}))?")
JSON = re.compile(r"application/json(?:[ \t]*;[ \t]*charset=utf-8)?", re.IGNORECASE)


def authority(text: str) -> tuple[str, int] | None:
    """Name and port, or None for anything but this computer."""
    match = AUTHORITY.fullmatch(text)
    port = int(match[2] or 80) if match else 0
    return (match[1], port) if match and port <= 65535 else None


def is_json(headers: Headers) -> bool:
    types = headers.getlist("content-type")
    return len(types) == 1 and JSON.fullmatch(types[0]) is not None


def refusal(headers: Headers) -> tuple[int, str, str] | None:
    """Forwarded headers are ignored: any client can write them."""
    hosts, origins = headers.getlist("host"), headers.getlist("origin")
    here = authority(hosts[0].lower()) if len(hosts) == 1 else None
    if here is None:
        return 400, "invalid_host", "Use localhost or 127.0.0.1 with a valid port."
    if origins:
        # Only plain HTTP is served here, so no other scheme can be the same origin.
        scheme, _, origin = origins[0].partition("://")
        same = len(origins) == 1 and scheme == "http" and authority(origin) == here
        allowed = same and headers.getlist("sec-fetch-site") in ([], ["same-origin"])
    else:
        allowed = not any(name.startswith("sec-fetch-") for name in headers)
    if not allowed:
        message = "A browser can only change records from a page of this address."
        return 403, "cross_origin_refused", message
    if origins and not is_json(headers):
        return 415, "json_required", "Send one Content-Type, application/json."
    return None


class WriteOrigin:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        # The router compares the decoded path too, so no spelling gets around this.
        if (
            scope["type"] == "http"
            and scope["method"] not in READS
            and scope["path"] != COMPARISON
            and (refused := refusal(Headers(scope=scope)))
        ):
            await body(*refused)(scope, receive, send)
            return
        await self.app(scope, receive, send)
