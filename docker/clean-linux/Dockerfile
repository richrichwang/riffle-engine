# The campaign Linux environment: GCC 14 with OpenMP, Python 3.12, Node 24.
# One file for development runs and for the release check.
#
#   docker build -t riffle-campaign:1 -f docker/clean-linux/Dockerfile .      # as first built, 2026-12-30
#   docker/clean-linux/build.sh                                                # the same, with every download pinned
#
# The first form is how the image used for the campaign's Linux runs was
# built: current ubuntu:24.04, current archive, Node checked against the
# checksum list published beside it, Python packages by version. build.sh
# passes the pins recorded in pins.env and requirements.lock: the base image
# by digest, a dated archive snapshot, the Node checksum and a hash for
# every Python file. Both forms install the same things.
#
# The pinned form and the npm layer have never been built. Build context:
# the repository root (only package.json, package-lock.json and
# docker/clean-linux/requirements.* are read; see .dockerignore there).
ARG BASE_IMAGE=ubuntu:24.04
FROM ${BASE_IMAGE}
ENV DEBIAN_FRONTEND=noninteractive
# Empty: the current archive. A snapshot.ubuntu.com timestamp such as
# 20261230T000000Z fixes every package version through its signed index.
# The address rewrite is the least certain line here: check it against the
# snapshot service's documentation on the first pinned build.
ARG APT_SNAPSHOT=
RUN if [ -n "${APT_SNAPSHOT}" ]; then \
      sed -i -E "s#https?://(archive|security)\.ubuntu\.com/ubuntu/?#http://snapshot.ubuntu.com/ubuntu/${APT_SNAPSHOT}/#; s#https?://ports\.ubuntu\.com/ubuntu-ports/?#http://snapshot.ubuntu.com/ubuntu/${APT_SNAPSHOT}/#" /etc/apt/sources.list.d/ubuntu.sources; \
    fi \
 && apt-get update && apt-get install -y --no-install-recommends \
      g++-14 gcc-14 make python3 python3-venv python3-dev git ca-certificates \
      zlib1g-dev binutils xz-utils curl time util-linux procps \
 && update-alternatives --install /usr/bin/g++ g++ /usr/bin/g++-14 100 \
 && update-alternatives --install /usr/bin/c++ c++ /usr/bin/g++-14 100 \
 && update-alternatives --install /usr/bin/gcc gcc /usr/bin/gcc-14 100 \
 && update-alternatives --install /usr/bin/cc cc /usr/bin/gcc-14 100 \
 && ln -sf /usr/bin/gcc-14 "/usr/bin/$(gcc-14 -dumpmachine)-gcc" \
 && ln -sf /usr/bin/g++-14 "/usr/bin/$(gcc-14 -dumpmachine)-g++" \
 && rm -rf /var/lib/apt/lists/*
ARG NODE_VERSION=24.22.1
# Empty: check the tarball against SHASUMS256.txt fetched with it. Set: check against this value.
ARG NODE_SHA256=
RUN set -eux; arch="$(dpkg --print-architecture)"; case "$arch" in arm64) n=arm64;; amd64) n=x64;; esac; \
    cd /tmp; curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${n}.tar.xz"; \
    if [ -n "${NODE_SHA256}" ]; then echo "${NODE_SHA256}  node-v${NODE_VERSION}-linux-${n}.tar.xz" | sha256sum -c -; \
    else curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"; grep " node-v${NODE_VERSION}-linux-${n}.tar.xz\$" SHASUMS256.txt | sha256sum -c -; fi; \
    tar -xJf "node-v${NODE_VERSION}-linux-${n}.tar.xz" -C /usr/local --strip-components=1; rm -f /tmp/node-* /tmp/SHASUMS256.txt; \
    node --version; npm --version
# Python packages. With hashes in requirements.lock every file is checked and
# only wheels are accepted, since a source build would fetch its build
# requirements unchecked. Without them, the versions in requirements.in.
COPY docker/clean-linux/requirements.in docker/clean-linux/requirements.lock /opt/clean/
RUN python3 -m venv /opt/venv \
 && if grep -q -- '--hash=sha256:' /opt/clean/requirements.lock; then \
      /opt/venv/bin/pip install --no-cache-dir --require-hashes --only-binary :all: -r /opt/clean/requirements.lock; \
    else /opt/venv/bin/pip install --no-cache-dir -r /opt/clean/requirements.in; fi \
 && /opt/venv/bin/pip freeze > /opt/venv/freeze.txt
ENV PATH=/opt/venv/bin:$PATH
# npm packages for this platform, in a cache that `npm ci --offline` can read
# in a container without network. npm checks each against the lock file's
# integrity hash. Not in the image first built on 2026-12-30.
COPY package.json package-lock.json /opt/clean/npm/
RUN cd /opt/clean/npm && npm ci --ignore-scripts --cache /opt/npm-cache && rm -rf node_modules
WORKDIR /work
