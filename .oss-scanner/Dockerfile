# The image https://github.com/anthropics/oss-scanner builds and then scans with no network.
# Versions are read from scripts/build/ci-images/spec.ts, rust-toolchain.toml and scripts/build/deps/webkit.ts.

# 24.04 has the libstdc++ (GCC 13) that the prebuilt WebKit is compiled with.
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    PATH=/src/build/debug:/opt/llvm/bin:/root/.cargo/bin:$PATH \
    BUN_DEBUG_QUIET_LOGS=1 \
    DO_NOT_TRACK=1 \
    PUPPETEER_SKIP_DOWNLOAD=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential ca-certificates cmake curl git libatomic1 nasm ninja-build perl pkg-config python3 \
        ruby unzip xz-utils \
        mariadb-server postgresql redis-server \
    && rm -rf /var/lib/apt/lists/*

COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun
COPY --from=oven/bun:canary /usr/local/bin/bun /usr/local/bin/bun-canary
RUN ln -s bun /usr/local/bin/bunx

COPY . /src
WORKDIR /src

RUN bun -e ' \
      const { pins } = await import("./scripts/build/ci-images/spec.ts"); \
      await import("./scripts/build/config.ts"); \
      const { WEBKIT_VERSION } = await import("./scripts/build/deps/webkit.ts"); \
      const arm = process.arch === "arm64"; \
      const platform = arm ? "linux-aarch64" : "linux-x64"; \
      console.log(`LLVM_MAJOR=${pins.llvm.version.split(".")[0]}`); \
      console.log(`RUSTUP_VERSION=${pins.rust.rustup}`); \
      console.log(`RUSTUP_SHA256=${pins.rust.rustupSha256[platform]}`); \
      console.log(`RUST_HOST=${arm ? "aarch64" : "x86_64"}-unknown-linux-gnu`); \
      console.log(`RUST_CHANNEL=${pins.rust.channel}`); \
      console.log(`NODE_VERSION=${pins.nodejs.version}`); \
      console.log(`NODE_SHA256=${pins.nodejs.sha256[platform]}`); \
      console.log(`NODE_ARCH=${process.arch}`); \
      console.log(`WEBKIT_VERSION=${WEBKIT_VERSION}`); \
    ' > /opt/pins \
    && cat /opt/pins

RUN . /opt/pins && . /etc/os-release \
    && curl -fsSL --retry 5 -o /etc/apt/keyrings/apt.llvm.org.asc https://apt.llvm.org/llvm-snapshot.gpg.key \
    && echo "deb [signed-by=/etc/apt/keyrings/apt.llvm.org.asc] https://apt.llvm.org/$VERSION_CODENAME/ llvm-toolchain-$VERSION_CODENAME-$LLVM_MAJOR main" \
        > /etc/apt/sources.list.d/llvm.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        clang-$LLVM_MAJOR clang-format-$LLVM_MAJOR libclang-rt-$LLVM_MAJOR-dev lld-$LLVM_MAJOR lldb-$LLVM_MAJOR \
        llvm-$LLVM_MAJOR \
    && rm -rf /var/lib/apt/lists/* /etc/apt/sources.list.d/llvm.list \
    && ln -s /usr/lib/llvm-$LLVM_MAJOR /opt/llvm

# All of rust-toolchain.toml: a `cargo` run by hand in /src first installs whatever is missing of it.
RUN . /opt/pins \
    && curl -fsSL --retry 5 -o /tmp/rustup-init \
        https://static.rust-lang.org/rustup/archive/$RUSTUP_VERSION/$RUST_HOST/rustup-init \
    && echo "$RUSTUP_SHA256  /tmp/rustup-init" | sha256sum -c \
    && chmod +x /tmp/rustup-init \
    && /tmp/rustup-init -y -q --no-modify-path --profile minimal --default-toolchain none \
    && rm /tmp/rustup-init \
    && rustup -q toolchain install --no-self-update --profile minimal \
    && rustup -q default $RUST_CHANNEL

RUN . /opt/pins \
    && curl -fsSL --retry 5 -o /tmp/node.tar.gz \
        https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.gz \
    && echo "$NODE_SHA256  /tmp/node.tar.gz" | sha256sum -c \
    && tar -xzf /tmp/node.tar.gz -C /usr/local --strip-components=1 --wildcards '*/bin' '*/include' '*/lib' \
    && rm /tmp/node.tar.gz

# The build links the prebuilt WebKit, which has headers only. These are its sources, to read.
RUN . /opt/pins \
    && git init -q vendor/WebKit \
    && cd vendor/WebKit \
    && git remote add origin https://github.com/oven-sh/WebKit \
    && git sparse-checkout set Source/JavaScriptCore Source/WTF Source/bmalloc Source/cmake \
    && git fetch -q --depth 1 --filter=blob:none origin $WEBKIT_VERSION \
    && git checkout -q --detach FETCH_HEAD

RUN bun install --frozen-lockfile \
    && (bun install --frozen-lockfile --cwd test || echo "WARNING: some packages of test/package.json did not install")

RUN bun run build

RUN cargo fetch --locked && cargo miri setup
ENV CARGO_NET_OFFLINE=true

# The users and databases of postgres_plain and mariadb_plain in test/docker.
RUN sed -i -E 's/(peer|scram-sha-256)$/trust/' /etc/postgresql/*/main/pg_hba.conf \
    && service postgresql start \
    && psql -U postgres -v ON_ERROR_STOP=1 -f test/docker/init-scripts/postgres/01-init.sql \
    && service postgresql stop \
    && service mariadb start \
    && mariadb -e "CREATE DATABASE bun_sql_test; ALTER USER root@localhost IDENTIFIED BY ''" \
    && service mariadb stop

RUN timeout 5m bun-debug test --timeout 30000 test/js/bun/http/bun-serve-routes.test.ts test/js/bun/archive.test.ts \
    || echo "WARNING: smoke tests failed"
