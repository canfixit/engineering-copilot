# SPDX-License-Identifier: Apache-2.0
"""Refuse request bodies far larger than any valid request."""

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.errors import body

MAX_BODY = 64 * 1024


class BodyLimit:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS"):
            await self.app(scope, receive, send)
            return
        # Counted while reading, because Content-Length may be absent or wrong.
        messages: list[Message] = []
        size = 0
        while True:
            message = await receive()
            messages.append(message)
            size += len(message.get("body", b""))
            if size > MAX_BODY:
                response = body(413, "body_too_large", f"The limit is {MAX_BODY} bytes.")
                await response(scope, receive, send)
                return
            if message["type"] != "http.request" or not message.get("more_body"):
                break

        async def replay() -> Message:
            return messages.pop(0) if messages else await receive()

        await self.app(scope, replay, send)
