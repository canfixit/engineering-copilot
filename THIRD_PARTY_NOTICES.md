# Third-party material

The repository contains no third-party source code. The Docker images install
these packages from Debian at build time.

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
