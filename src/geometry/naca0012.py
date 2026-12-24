# SPDX-License-Identifier: Apache-2.0
"""Corrected sharp-trailing-edge NACA 0012 section, unit chord.

Profile: NASA Turbulence Modeling Resource, 2D NACA 0012 validation case,
https://tmbwg.github.io/turbmodels/naca0012_val.html
"""
import math

SURFACE_INTERVALS = 160  # straight segments per side


def half_thickness(x):
    return 0.594689181*(0.298222773*math.sqrt(x) - 0.127125232*x
                        - 0.357907906*x**2 + 0.291984971*x**3 - 0.105174606*x**4)


def surface(n=SURFACE_INTERVALS):
    """Cosine-spaced points, upper trailing edge to leading edge to lower."""
    for i in range(2*n+1):
        x = (1 - math.cos(math.pi*abs(i-n)/n)) / 2
        y = half_thickness(x)
        yield x, y if i < n else -y


def upper_wall(n=SURFACE_INTERVALS):
    """Upper wall vertices, leading to trailing edge, closed at (1, 0)."""
    points = list(reversed(list(surface(n))[:n+1]))
    points[0], points[-1] = (0., 0.), (1., 0.)
    return points
