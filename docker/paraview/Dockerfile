# SPDX-License-Identifier: Apache-2.0
# Debian ParaView 5.11 with software OpenGL. GUI through WSLg, PNG through Xvfb.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        paraview=5.11.0+dfsg-1+b1 python3-paraview=5.11.0+dfsg-1+b1 \
        libgl1-mesa-dri libglx-mesa0 mesa-utils xvfb \
        fonts-dejavu-core libxkbcommon-x11-0 libxcb-xinerama0 \
    && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp/pv-home XDG_RUNTIME_DIR=/tmp/pv-runtime QT_QPA_PLATFORM=xcb \
    QT_X11_NO_MITSHM=1 LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe \
    PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/app/src
COPY entrypoint.sh /opt/viewer/
RUN bash -n /opt/viewer/entrypoint.sh && command -v paraview Xvfb glxinfo \
    && pvpython -c "import paraview.simple"
USER 10001:10001
WORKDIR /exports
ENTRYPOINT ["/bin/bash", "/opt/viewer/entrypoint.sh"]
