#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Stands in for the solver. Fails at 0 degrees and succeeds at 5 degrees.
echo "STUB SOLVER, not OpenFOAM, in $(pwd)"
case "$(pwd)" in
    */aoa0) echo '--> FOAM FATAL ERROR (stub)'; exit 1;;
    */aoa5) echo 'End';;
    *) exit 2;;
esac
