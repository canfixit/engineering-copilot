# SPDX-License-Identifier: Apache-2.0
# Python 3.12 with Debian's OpenFOAM v1912 (OpenCFD, patch 200626).
# Project source is mounted read-only at run time, so it never enters the image.
FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
RUN apt-get update && apt-get install -y --no-install-recommends \
        openfoam=1912.200626-1+b1 libopenfoam=1912.200626-1+b1 \
    && rm -rf /var/lib/apt/lists/*
ENV WM_PROJECT_DIR=/usr/share/openfoam HOME=/tmp \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/src
RUN command -v blockMesh checkMesh foamDictionary simpleFoam
WORKDIR /work
USER 10001:10001
