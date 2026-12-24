# SPDX-License-Identifier: Apache-2.0
"""Reference quantities and validated case parameters."""
import json
import math

RHO = 1.225          # kg/m^3
NU = 1.5e-5          # m^2/s
CHORD = 1.           # m
SPAN = 1.            # m
AREA = CHORD*SPAN    # m^2
SPEED = 30           # m/s
ANGLES = (0, 5)      # degrees
ITERATIONS = 2000


def reynolds(speed=SPEED, chord=CHORD, nu=NU):
    return speed*chord/nu


def propose(angle, speed=SPEED):
    """Velocity and force axes for a supported case. The aerofoil stays fixed."""
    if (isinstance(angle, bool) or isinstance(speed, bool)
            or angle not in ANGLES or speed != SPEED):
        raise ValueError("Only 0 and 5 degrees at 30 m/s are supported")
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    return dict(angle_deg=angle, U_m_s=[speed*c, speed*s, 0],
                dragDir=[c, s, 0], liftDir=[-s, c, 0])


def load_case(path):
    """Read a cases/naca0012/aoa*/case.json file. Unknown keys are rejected."""
    data = json.loads(path.read_text())
    if set(data) != {'case', 'angle_deg', 'speed_m_s', 'mesh'}:
        raise ValueError(f'Unexpected keys in {path}')
    if data['case'] != 'naca0012' or data['mesh'] != 'revised':
        raise ValueError(f'Unsupported case or mesh in {path}')
    return propose(data['angle_deg'], data['speed_m_s'])
