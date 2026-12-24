# SPDX-License-Identifier: Apache-2.0
"""Framed views of the volume mesh using ParaView's OpenFOAM reader."""
import os

import paraview.simple as pv

from postprocessing.case_info import mesh_cells

reader = pv.OpenFOAMReader(FileName='/tmp/case/case.foam')
reader.UpdatePipelineInformation()
reader.MeshRegions = ['internalMesh']
reader.CellArrays = []
if 'Decomposepolyhedra' in reader.ListProperties():
    reader.Decomposepolyhedra = 0
reader.UpdatePipeline()
info = reader.GetDataInformation()
count = info.GetNumberOfCells()
print('Internal cells:', count, 'Bounds:', info.GetBounds(), flush=True)
if count != mesh_cells('/tmp/case'):
    raise RuntimeError('Unexpected cell count. Check the case path and reader output.')

png = os.environ['MODE'] == 'png'
view = pv.GetActiveViewOrCreate('RenderView')
if png:
    view.ViewSize = [1600, 1000]
display = pv.Show(reader, view)
# The mesh-only reader has no active scalar. ParaView 5.11's ColorBy
# cannot resolve its initial NONE association. Only clear an active field.
if display.ColorArrayName[1]:
    display.SetScalarColoring(None, 0)
display.Representation = 'Surface With Edges'
display.DiffuseColor = [0.87, 0.93, 0.96]
display.AmbientColor = [0.87, 0.93, 0.96]
display.EdgeColor = [0.08, 0.22, 0.31]
view.CameraParallelProjection = 1
view.CameraViewUp = [0, 1, 0]
pv.Render(view)
width, height = view.ViewSize
aspect = max(0.25, width / max(height, 1))
frames = {'airfoil': (.5, 1.22, .32), 'leading': (.014, .12, .10),
          'trailing': (1., .10, .05), 'wake': (1.65, 1.6, .5),
          'domain': (5.5, 54., 43.)}
x, span, depth = frames[os.environ['FRAME']]
view.CameraPosition = [x, 0, 65]
view.CameraFocalPoint = [x, 0, .5]
view.CameraParallelScale = max(depth, span / aspect) / 2
pv.Render(view)
if png:
    pv.SaveScreenshot('/exports/mesh.png', view, ImageResolution=[1600, 1000])
    print('Saved mesh.png', flush=True)
