# Clean Linux environment for the release checks and the solver panel.
# Written but never built: the machine it was written on may not start Docker
# or use the network. Treat every step as untested until the first build.
#
# Nothing is downloaded unpinned. The build refuses to start without:
#   BASE_IMAGE    ubuntu:24.04 by digest, e.g. ubuntu@sha256:<64 hex>
#   APT_SNAPSHOT  a snapshot.ubuntu.com timestamp, e.g. 20261230T000000Z
#   NODE_SHA256   SHA-256 of node-v${NODE_VERSION}-linux-<arch>.tar.xz from
#                 https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt
# and a requirements.lock with a hash for every Python file (see pin.sh).
# Pinned inside the repository already: npm packages (package-lock.json
# integrity), the MIT engine and opponents (competition/pins.json SHA-256),
# OpenSolver (commit below; scripts/open19.py checks the source fingerprint
# before every use).
#
# Build context: the repository root. See build.sh.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}

ARG APT_SNAPSHOT
ARG NODE_VERSION=24.24.0
ARG NODE_SHA256
ARG OPENSOLVER_COMMIT=91580f6b6b0b536d4e92b95d886576ac9a35b680
ARG TARGETARCH
ENV DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8

# apt packages come from a dated snapshot of the archive, whose signed index
# fixes every package version and checksum. The address rewrite below is the
# least certain line in this file: check it against the snapshot service's
# documentation on the first build.
# Toolchain the archived records name: GCC 14 with OpenMP, Make, Python 3.12,
# zlib headers and binutils for OpenSolver, util-linux for taskset, MPI for
# the optional distributed test.
RUN test -n "${APT_SNAPSHOT}" && test -n "${NODE_SHA256}" \
 && sed -i -E "s#https?://(archive|security)\.ubuntu\.com/ubuntu/?#http://snapshot.ubuntu.com/ubuntu/${APT_SNAPSHOT}/#; s#https?://ports\.ubuntu\.com/ubuntu-ports/?#http://snapshot.ubuntu.com/ubuntu/${APT_SNAPSHOT}/#" /etc/apt/sources.list.d/ubuntu.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      g++-14 make python3 python3-venv python3-dev git ca-certificates curl xz-utils \
      zlib1g-dev binutils util-linux libopenmpi-dev openmpi-bin \
 && update-alternatives --install /usr/bin/g++ g++ /usr/bin/g++-14 100 \
 && update-alternatives --install /usr/bin/c++ c++ /usr/bin/g++-14 100 \
 && update-alternatives --install /usr/bin/gcc gcc /usr/bin/gcc-14 100 \
 && rm -rf /var/lib/apt/lists/* \
 && g++ --version && python3 --version

# Node, checked against the published checksum.
RUN arch="$( [ "${TARGETARCH}" = amd64 ] && echo x64 || echo arm64 )" \
 && file="node-v${NODE_VERSION}-linux-${arch}.tar.xz" \
 && curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${file}" \
 && echo "${NODE_SHA256}  ${file}" | sha256sum -c - \
 && tar -xJf "${file}" -C /usr/local --strip-components=1 && rm "${file}" \
 && node --version

# Python packages, every file hash-checked. Wheels only: a source build would
# fetch its build requirements without hashes. If a package has no wheel for
# this platform the build stops here, and its build requirements have to be
# pinned before going on.
COPY docker/clean-linux/requirements.lock /opt/clean/requirements.lock
RUN python3 -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir --require-hashes --only-binary :all: -r /opt/clean/requirements.lock
ENV PATH=/opt/venv/bin:$PATH

# npm packages into a cache the offline install reads. The lock file's
# integrity hashes are verified by npm.
COPY package.json package-lock.json /opt/clean/npm/
RUN cd /opt/clean/npm && npm ci --ignore-scripts --cache /opt/npm-cache && rm -rf node_modules

# MIT Pokerbots 2026 engine and public opponents 4 and 5, verified file by
# file against competition/pins.json by the repository's own fetcher.
COPY competition/pins.json competition/sources.py /opt/clean/mit/
RUN cd /opt/clean/mit && python3 sources.py /opt/mit --ids 4 5

# OpenSolver at the pinned commit, built as the archived runs built it.
# x86-64 only: on other platforms the source is fetched but not built.
RUN git clone https://github.com/weston/OpenSolver.git /opt/opensolver \
 && git -C /opt/opensolver checkout --detach "${OPENSOLVER_COMMIT}" \
 && test "$(git -C /opt/opensolver rev-parse HEAD)" = "${OPENSOLVER_COMMIT}" \
 && if [ "${TARGETARCH}" = amd64 ]; then make -C /opt/opensolver -j1 CXX=g++ solver; fi

COPY docker/clean-linux/inside.sh /opt/clean/inside.sh
RUN chmod +x /opt/clean/inside.sh
WORKDIR /work
ENTRYPOINT ["/opt/clean/inside.sh"]
