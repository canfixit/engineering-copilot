# SPDX-License-Identifier: Apache-2.0
# The OpenFOAM image with simpleFoam replaced by a script that writes synthetic results.
# Meshing is real. The flow solver is not in this image.
ARG BASE
FROM ${BASE}
ARG MODE=converged
LABEL engineering-copilot.stub-solver=true
ENV STUB_MODE=${MODE}
COPY --chmod=755 simpleFoam.py /usr/bin/simpleFoam
