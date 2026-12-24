# SPDX-License-Identifier: Apache-2.0
# The OpenFOAM image with simpleFoam replaced by a script. Never runs CFD.
ARG BASE
FROM ${BASE}
LABEL engineering-copilot.stub-solver=true
COPY --chmod=755 simpleFoam.sh /usr/bin/simpleFoam
