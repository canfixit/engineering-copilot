# SPDX-License-Identifier: Apache-2.0
# Engineering workbench. Build with compose.web.yaml. Contains no credentials, no solver
# and no Docker client.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS dev
ENV HOME=/tmp NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
WORKDIR /app
COPY package.json package-lock.json ./
# Packages cannot run code while they are installed. None of these needs to.
RUN npm ci --ignore-scripts --no-audit && npm cache clean --force
USER 10001:10001

FROM dev AS build
USER root
COPY . .
RUN npm run build

FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS runtime
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
# The image's own entrypoint edits its configuration, which a read-only container cannot.
ENTRYPOINT ["nginx", "-g", "daemon off;"]
