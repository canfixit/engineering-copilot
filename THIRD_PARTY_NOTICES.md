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
| [Python](https://www.python.org) | 3.12 | PSF-2.0 | Scripts, tests and API |
| Debian Bookworm base images | see Dockerfiles | Various | Base system |

The API image installs Python packages from PyPI. Exact versions, including indirect
dependencies, are in `backend/requirements/`.

| Component | Licence | Use |
|---|---|---|
| [FastAPI](https://fastapi.tiangolo.com), [Pydantic](https://pydantic.dev), [SQLAlchemy](https://www.sqlalchemy.org), [Alembic](https://alembic.sqlalchemy.org) | MIT | API, validation, persistence, migrations |
| [Uvicorn](https://www.uvicorn.org) | BSD-3-Clause | HTTP server |
| [Psycopg](https://www.psycopg.org) | LGPL-3.0 | PostgreSQL driver |
| [pytest](https://pytest.org), [Ruff](https://docs.astral.sh/ruff/) | MIT | Tests and lint only |
| [HTTPX](https://www.python-httpx.org) | BSD-3-Clause | Tests only |
| [PostgreSQL](https://www.postgresql.org) 17, official Docker image | PostgreSQL License | Database |

The workbench image contains [React](https://react.dev), [Chart.js](https://www.chartjs.org) and
its dependency [@kurkle/color](https://github.com/kurkle/color) (all MIT) in the built files, and
[nginx](https://nginx.org) (BSD-2-Clause) on Alpine Linux. Vite, Vitest, TypeScript,
ESLint, Testing Library, jsdom, openapi-typescript (all MIT or Apache-2.0) and axe-core
(MPL-2.0) are used for development only. Exact versions are in `frontend/package-lock.json`.

The API image also contains the GPL-licensed case dictionaries, which it reads as data.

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
