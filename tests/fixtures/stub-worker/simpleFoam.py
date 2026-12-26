#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""STUB SOLVER. Writes made-up output in OpenFOAM's format. It does not compute a flow.

The pressure is zero everywhere, so the independent pressure integration agrees with the
reported pressure coefficients, which are zero too. STUB_MODE selects the outcome.
"""
import math
import os
from pathlib import Path
import sys
import time

CELLS, FACES, ITERATIONS, YPLUS = 80640, 320, 2000, 45
HEADER = 'FoamFile\n{\n    version 2.0;\n    format ascii;\n}\n'


def iteration(i, mode):
    decay = math.exp(-i/60)
    noise = .02*(-1)**i if mode == 'unconverged' else 0
    residual = 1e-3 if mode == 'unconverged' else 1e-7+decay*.1
    fields = ['Ux', 'Uy', 'p', 'p', 'omega', 'k']
    if mode == 'no-residuals':
        fields.remove('omega')
    lines = [f'Time = {i}', '']
    lines += [f'stub:  Solving for {f}, Initial residual = {residual:.6g}, Final residual = 1e-09, No Iterations 1'
              for f in fields]
    lines += [f'    CmPitch  : 0\t(pressure: 0\tviscous: 0)',
              f'    Cd       : {.01+.01*decay+noise/10:.9g}\t(pressure: 0\tviscous: 0)',
              f'    Cl       : {.1-.1*decay+noise:.9g}\t(pressure: 0\tviscous: 0)', '']
    return '\n'.join(lines)


def write_results():
    out = Path(str(ITERATIONS))
    out.mkdir(exist_ok=True)
    (out/'p').write_text(HEADER+f'internalField nonuniform List<scalar>\n{CELLS}\n(\n'+'0\n'*CELLS
                         + ');\nboundaryField\n{\n    airfoil\n    {\n        type zeroGradient;\n    }\n}\n')
    (out/'yPlus').write_text(HEADER+'boundaryField\n{\n    airfoil\n    {\n        type calculated;\n'
                             f'        value nonuniform List<scalar>\n{FACES}\n(\n'+f'{YPLUS}\n'*FACES+');\n    }\n}\n')
    forces = Path('postProcessing/coefficients/0')
    forces.mkdir(parents=True, exist_ok=True)
    (forces/'coefficient.dat').write_text('# STUB SOLVER output\n# pitchAxis : (0 0 -1)\n')


def main():
    mode = os.environ.get('STUB_MODE', '')
    print(f'STUB SOLVER, not OpenFOAM. Synthetic output, mode {mode}', flush=True)
    if mode == 'fail':
        print('Time = 1\n--> FOAM FATAL ERROR: \nstub failure\n', flush=True)
        sys.exit(1)
    if mode == 'slow':
        print(iteration(1, mode), flush=True)
        time.sleep(600)
        sys.exit(2)
    if mode not in ('converged', 'unconverged', 'no-residuals'):
        sys.exit(f'Unknown STUB_MODE {mode!r}')
    for i in range(1, ITERATIONS+1):
        print(iteration(i, mode))
    print(f'    patch airfoil y+ : min = {YPLUS}, max = {YPLUS}, average = {YPLUS}')
    write_results()
    print('End\n', flush=True)


if __name__ == '__main__':
    main()
