# Peer-solver bench image: the campaign Linux image plus cmake (TexasSolver)
# and one pinned stable Rust toolchain with the crates postflop-solver needs.
#
# Build (from this repository; three small named contexts, no big context):
#   docker build -t riffle-bench-peers:1 \
#     --build-context pfs=PATH/TO/postflop-solver \
#     --build-context adapter=scripts/peers2/pfs-adapter \
#     docker/bench-peers
#
# Nothing here runs third-party code: cargo fetch only downloads the crates
# named in the adapter's Cargo.lock. Builds and solves happen later, in
# containers started with --network none.
FROM riffle-campaign:1 AS toolchain
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
 && rm -rf /var/lib/apt/lists/* && cmake --version | head -1
ARG RUSTUP_VERSION=1.29.4
ARG RUST_VERSION=1.101.0
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo
ENV PATH=/opt/cargo/bin:$PATH
RUN set -eux; t="$(uname -m)-unknown-linux-gnu"; cd /tmp; \
    curl -fsSLO "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${t}/rustup-init"; \
    curl -fsSL "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${t}/rustup-init.sha256" -o sum; \
    echo "$(cut -d' ' -f1 sum)  rustup-init" | sha256sum -c -; sha256sum rustup-init > /opt/rustup-init.sha256; \
    chmod +x rustup-init; \
    ./rustup-init -y --no-modify-path --profile minimal --default-toolchain "${RUST_VERSION}"; \
    rm -f rustup-init sum; rm -rf /opt/rustup/downloads /opt/rustup/tmp; \
    rustc --version; cargo --version; chmod -R a+rX /opt/rustup /opt/cargo
FROM toolchain
# The crates of the adapter's lockfile, for offline builds. The peer source is
# only read here (its manifest is needed to resolve the path dependency).
RUN --mount=type=bind,from=pfs,target=/peers/postflop-solver \
    --mount=type=bind,from=adapter,target=/adapter \
    set -eux; cargo fetch --locked --manifest-path /adapter/Cargo.toml; \
    ls /opt/cargo/registry/cache/*/ > /opt/cargo/crates.txt; cat /opt/cargo/crates.txt; \
    chmod -R a+rX /opt/cargo
WORKDIR /work
