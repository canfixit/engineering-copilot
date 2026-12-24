# SPDX-License-Identifier: Apache-2.0
"""Render a synthetic sphere to confirm ParaView and off-screen OpenGL work."""
from pathlib import Path

import paraview.simple as pv

view = pv.GetActiveViewOrCreate('RenderView')
pv.Show(pv.Sphere(), view)
pv.Render(view)
pv.SaveScreenshot('/exports/smoke.png', view, ImageResolution=[320, 240])
data = Path('/exports/smoke.png').read_bytes()
assert data.startswith(b'\x89PNG') and len(data) > 1000
print('ok    ParaView', pv.GetParaViewVersion(), 'rendered', len(data), 'bytes')
