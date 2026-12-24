# SPDX-License-Identifier: Apache-2.0
"""Pressure, speed or velocity-vector view of a solved case. Run by pvpython.

Vector mode samples the velocity in the cell containing each point, on rows
offset from the wall and a background grid, and writes the samples to CSV.
"""
import os

import paraview.simple as pv

from geometry.naca0012 import upper_wall
from postprocessing.case_info import mesh_cells

field = os.environ['FIELD']
png = os.environ['MODE'] == 'png'
vectors = os.environ.get('PLOT') == 'vectors'
cells = mesh_cells('/tmp/case')
print('Opening iteration 2000, field', field, flush=True)
r = pv.OpenFOAMReader(FileName='/tmp/case/case.foam')
r.UpdatePipelineInformation()
r.MeshRegions = ['internalMesh']
r.CellArrays = [field]
if 'Createcelltopointfiltereddata' in r.ListProperties():
    r.Createcelltopointfiltereddata = 0
if 2000.0 not in list(r.TimestepValues):
    raise RuntimeError('Reader did not find iteration 2000')
r.UpdatePipeline(2000.0)
if r.GetDataInformation().GetNumberOfCells() != cells or field not in r.CellData.keys():
    raise RuntimeError('Check case cell count and available fields')
print(f'Loaded {cells:,} cells. Range:', r.CellData[field].GetRange(-1 if field == 'U' else 0), flush=True)
v = pv.GetActiveViewOrCreate('RenderView')
if png:
    v.ViewSize = [2000, 900] if vectors else [1200, 600]
v.ViewTime = 2000.
if vectors:
    # Query actual containing cells, leaving the airfoil interior empty.
    from paraview import servermanager
    from vtkmodules.vtkCommonCore import vtkPoints, vtkFloatArray
    from vtkmodules.vtkCommonDataModel import vtkStaticCellLocator, vtkPolyData, vtkCellArray
    import csv
    import math
    data = servermanager.Fetch(r)
    blocks = []
    if data.IsA('vtkCompositeDataSet'):
        it = data.NewIterator()
        it.SkipEmptyNodesOn()
        it.InitTraversal()
        while not it.IsDoneWithTraversal():
            blocks.append(it.GetCurrentDataObject())
            it.GoToNextItem()
    else:
        blocks.append(data)
    mesh = next(b for b in blocks if b.GetNumberOfCells() == cells)
    u = mesh.GetCellData().GetArray('U')
    if u is None or u.GetNumberOfComponents() != 3:
        raise ValueError('Missing cell velocity vectors')
    loc = vtkStaticCellLocator()
    loc.SetDataSet(mesh)
    loc.BuildLocator()
    pts, verts, vel = vtkPoints(), vtkCellArray(), vtkFloatArray()
    vel.SetName('U')
    vel.SetNumberOfComponents(3)
    speed = vtkFloatArray()
    speed.SetName('Speed')
    # The same 160 straight segments per side as the mesh.
    wall = upper_wall()

    def offset_row(h):
        path = []
        for i,(x,y) in enumerate(wall):
            a,b = wall[max(0,i-1)],wall[min(160,i+1)]
            dx,dy = b[0]-a[0],b[1]-a[1]
            if i == 0:
                dx = 0.
            length = math.hypot(dx,dy)
            path.append((x-h*dy/length,y+h*dx/length))
        arc = [0.]
        for a,b in zip(path,path[1:]):
            arc.append(arc[-1]+math.dist(a,b))
        n = round(arc[-1]/.025)
        j = 1
        for k in range(n):
            s = (k+.5)*arc[-1]/n
            while arc[j] < s:
                j += 1
            t = (s-arc[j-1])/(arc[j]-arc[j-1])
            yield tuple(a+t*(b-a) for a,b in zip(path[j-1],path[j]))

    def clearance(x,y):
        y = abs(y)
        best = math.inf
        for (a,b),(c,d) in zip(wall,wall[1:]):
            dx,dy = c-a,d-b
            t = min(1.,max(0.,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy)))
            best = min(best,math.hypot(x-a-t*dx,y-b-t*dy))
        return best

    scale = .00049
    records = []
    def sample(x,y,region):
        pos = (x,y,.5)
        cell = loc.FindCell(pos)
        if cell < 0:
            if region != 'outer':
                raise RuntimeError('Wall offset lies outside the fluid')
            return
        ux,uy,uz = u.GetTuple3(cell)
        magnitude = math.hypot(ux,uy,uz)
        if not math.isfinite(magnitude):
            raise ValueError(f'Non-finite velocity in cell {cell}')
        # ParaView arrows start at their tail. Keep the true sample in the CSV.
        for fraction in (-.5,-.25,0,.25,.5):
            px,py = x+fraction*scale*ux,y+fraction*scale*uy
            if loc.FindCell((px,py,.5)) < 0 or clearance(px,py)<.003:
                if region != 'outer':
                    print('Omitted glyph too close to wall:',pos,flush=True)
                return
        tail = (x-.5*scale*ux,y-.5*scale*uy,.5-.5*scale*uz)
        verts.InsertNextCell(1)
        verts.InsertCellPoint(pts.InsertNextPoint(tail))
        vel.InsertNextTuple3(ux,uy,uz)
        speed.InsertNextValue(magnitude)
        records.append((*pos,ux,uy,uz,magnitude,region,clearance(x,y)))

    for h in (.007,.024):
        first = len(records)
        for x,y in offset_row(h):
            for sign in (1,-1):
                sample(x,sign*y,f'offset_{round(h*1000)}mm')
        row = records[first:]
        if not row:
            raise RuntimeError('Empty offset row')
        print('Offset', h, 'arrows',len(row),'distance range (m)',
              min(r[-1] for r in row),max(r[-1] for r in row),flush=True)
    for j in range(-12,13):
        for i in range(-7,55):
            x,y = i*.025+.001,j*.02
            if x >= 1.025 or clearance(x,y) >= .039:
                sample(x,y,'outer')
    if pts.GetNumberOfPoints() < 1000:
        raise RuntimeError('Insufficient valid velocity samples')
    samples = vtkPolyData()
    samples.SetPoints(pts)
    samples.SetVerts(verts)
    samples.GetPointData().SetVectors(vel)
    samples.GetPointData().SetScalars(speed)
    with open('/exports/U-samples.csv','w',newline='') as out:
        writer = csv.writer(out)
        writer.writerow(['x_m','y_m','z_m','Ux_m_s','Uy_m_s','Uz_m_s','speed_m_s','row','distance_m'])
        writer.writerows(records)
    # Both GUI and pvpython use the built-in server in this container.
    seeds = pv.TrivialProducer()
    seeds.GetClientSideObject().SetOutput(samples)
    seeds.UpdatePipeline()
    if (seeds.GetDataInformation().GetNumberOfPoints() != pts.GetNumberOfPoints()
            or not {'U','Speed'}.issubset(seeds.PointData.keys())):
        raise RuntimeError('Velocity samples missing from the ParaView pipeline')
    print('Verified samples:', pts.GetNumberOfPoints(), 'speed range:',speed.GetRange(),flush=True)
    arrows = pv.Glyph(Input=seeds, GlyphType='Arrow')
    arrows.OrientationArray = ['POINTS','U']
    arrows.ScaleArray = ['POINTS','U']
    arrows.ScaleFactor = scale
    arrows.GlyphMode = 'All Points'
    arrows.GlyphType.ShaftRadius = .045
    arrows.GlyphType.TipRadius = .14
    arrows.UpdatePipeline()
    if arrows.GetDataInformation().GetNumberOfPoints() == 0 or 'Speed' not in arrows.PointData.keys():
        raise RuntimeError('Glyph geometry or speed array missing')
    print('Velocity arrows:', pts.GetNumberOfPoints(), flush=True)
    section = pv.Slice(Input=r)
    section.SliceType = 'Plane'
    section.SliceType.Origin = [.5,0,.5]
    section.SliceType.Normal = [0,0,1]
    edge = pv.FeatureEdges(Input=section)
    edge.BoundaryEdges = 1
    edge.FeatureEdges = 0
    edge.NonManifoldEdges = 0
    edge.ManifoldEdges = 0
    outline = pv.Show(edge, v)
    outline.LineWidth = 2
    outline.DiffuseColor = [0.12,0.16,0.20]
    outline.AmbientColor = [0.12,0.16,0.20]
    v.UseColorPaletteForBackground = 0
    v.Background = [1.,1.,1.]
    d = pv.Show(arrows, v)
else:
    d = pv.Show(r, v)
d.Representation = 'Surface'
colour = ('POINTS','Speed') if vectors else (('CELLS','U','Magnitude') if field == 'U' else ('CELLS','p'))
pv.ColorBy(d, colour)
d.RescaleTransferFunctionToDataRange(False, True)
d.SetScalarBarVisibility(v, True)
lut = pv.GetColorTransferFunction(colour[1])
bar = pv.GetScalarBar(lut, v)
bar.Title = 'Speed (m/s)' if field == 'U' else 'Kinematic pressure (m²/s²)'
bar.ComponentTitle = ''
if vectors:
    bar.TitleColor = [0.1,0.1,0.1]
    bar.LabelColor = [0.1,0.1,0.1]
    lut.ApplyPreset('Viridis (matplotlib)', True)
    lut.RescaleTransferFunction(0., max(40., math.ceil(speed.GetRange()[1])))
pv._DisableFirstRenderCameraReset()
v.CameraParallelProjection = 1
v.CameraViewUp = [0, 1, 0]
focus = .69 if vectors else .6
v.CameraPosition = [focus, 0, 65]
v.CameraFocalPoint = [focus, 0, .5]
w,h = v.ViewSize
v.CameraParallelScale = max(.35, (.93 if vectors else .83)*h/max(w, 1))
print('Rendering', flush=True)
pv.Render(v)
print('Render complete', flush=True)
if png or vectors:
    name = 'U-vectors.png' if vectors else field+'.png'
    pv.SaveScreenshot('/exports/'+name, v)
    print('Saved', name, flush=True)
