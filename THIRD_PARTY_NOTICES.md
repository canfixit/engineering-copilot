# Third-party material

## OpenFOAM case dictionaries

`cases/naca0012/template/` is treated as adapted from the OpenFOAM v1912 tutorials,
Copyright 2011-2018 OpenFOAM Foundation and 2014-2018 OpenCFD Ltd, and is licensed
under [GPL-3.0-or-later](LICENSES/GPL-3.0-or-later.txt). The basis for this is in
[cases/naca0012/README.md](cases/naca0012/README.md). The project's Python code reads
these files as data and is licensed separately.

## Software installed by the Docker images

No source or binaries of these packages are in the repository. They are installed
from Debian at build time.

| Component | Version | Licence | Use |
|---|---|---|---|
| [OpenFOAM](https://www.openfoam.com) (OpenCFD) | 1912.200626-1+b1 | GPL-3.0-or-later | Meshing, solver, function objects. Run as separate programs. |
| [ParaView](https://www.paraview.org) | 5.11.0+dfsg-1+b1 | BSD-3-Clause and bundled licences | Rendering |
| [Python](https://www.python.org) | 3.12 | PSF-2.0 | Scripts and tests, standard library only |
| Debian Bookworm base images | see Dockerfiles | Various | Base system |

Distributing a built image also distributes GPL software, with the obligations
that carries. This project publishes Dockerfiles only.

## Case definition

The aerofoil equation comes from the
[2D NACA 0012 validation case](https://tmbwg.github.io/turbmodels/naca0012_val.html)
of the Turbulence Modeling Resource, originally hosted by NASA Langley Research
Center. No grids, experimental data or text from that site are included.

The logs in `evidence/examples/` are output of OpenFOAM and carry its banner.
OpenFOAM is a registered trademark of OpenCFD Ltd. This project is not approved
or endorsed by OpenCFD Ltd, NASA or Kitware.
