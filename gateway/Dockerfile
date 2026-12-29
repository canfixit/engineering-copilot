# SPDX-License-Identifier: Apache-2.0
# The gateway of docs/adr/0005-responses-gateway.md. Build with compose.copilot.yaml. It has no
# dependency but Node, and no credential: that is a file which exists only while it runs.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
WORKDIR /app
COPY package.json ./
COPY src ./src
USER 10001:10001
EXPOSE 8090
# Without the option, a signal would open Node's debugger.
ENTRYPOINT ["node", "--disable-sigusr1", "src/main.js"]

# Made-up answers. The other images have none of them.
FROM runtime AS fake
COPY fake ./fake
ENTRYPOINT ["node", "--disable-sigusr1", "fake/main.js"]

# The two other parts of docs/adr/0006-rehearsal-sender.md. Only compose.rehearsal.yaml uses them.
FROM runtime AS sender
COPY sender ./sender
EXPOSE 8091
ENTRYPOINT ["node", "--disable-sigusr1", "sender/main.js"]

FROM fake AS provider
EXPOSE 443
ENTRYPOINT ["node", "--disable-sigusr1", "fake/provider.js"]
