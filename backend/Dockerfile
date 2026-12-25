# SPDX-License-Identifier: Apache-2.0
# Engineering workflow API. Build from the repository root with compose.yaml.
# Contains no solver, no Docker client and no credentials.
FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app/backend:/app/src HOME=/tmp
# The base image has no bytecode, and containers cannot write any. Without it, every
# single step of the execution worker would compile the standard library again.
ARG COMPILE="python -m compileall -q -j 0 --invalidation-mode unchecked-hash /usr/local/lib/python3.12"
WORKDIR /app/backend

# Tests and lint. Source is mounted read-only at run time.
FROM base AS dev
ARG COMPILE
COPY backend/requirements/dev.txt /tmp/requirements.txt
RUN pip install --require-hashes --only-binary=:all: -r /tmp/requirements.txt && $COMPILE
USER 10001:10001

FROM base AS runtime
ARG COMPILE
COPY backend/requirements/runtime.txt /tmp/requirements.txt
RUN pip install --require-hashes --only-binary=:all: -r /tmp/requirements.txt && $COMPILE
COPY src /app/src
COPY cases /app/cases
COPY backend/alembic.ini /app/backend/alembic.ini
COPY backend/migrations /app/backend/migrations
COPY backend/app /app/backend/app
USER 10001:10001
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header"]
