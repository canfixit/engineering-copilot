# SPDX-License-Identifier: Apache-2.0
# The gateway of docs/adr/0005-responses-gateway.md. Build with compose.copilot.yaml. It has no
# dependency but Node. No image has a credential: that is a file of the sender, only while it runs.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY --from=grammar grammar.ts /frontend/src/copilot/grammar.ts
USER 10001:10001
EXPOSE 8090
# Without the option, a signal would open Node's debugger.
ENTRYPOINT ["node", "--disable-sigusr1", "src/main.js"]

# Made-up answers. The other images have none of them.
FROM runtime AS fake
COPY fake ./fake
ENTRYPOINT ["node", "--disable-sigusr1", "fake/main.js"]

# The sender of docs/adr/0006-rehearsal-sender.md. compose.copilot.yaml starts sender/live.js instead.
FROM runtime AS sender
COPY sender ./sender
EXPOSE 8091
ENTRYPOINT ["node", "--disable-sigusr1", "sender/main.js"]

# The only way out of docs/adr/0007-live-sender.md.
FROM runtime AS egress
COPY egress ./egress
EXPOSE 443
ENTRYPOINT ["node", "--disable-sigusr1", "egress/main.js"]

# The stand-in of a rehearsal. Only tests use it.
FROM fake AS provider
EXPOSE 443
ENTRYPOINT ["node", "--disable-sigusr1", "fake/provider.js"]
