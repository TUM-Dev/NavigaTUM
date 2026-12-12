# https://docs.docker.com/build/attestations/sbom/#scan-build-context
ARG BUILDKIT_SBOM_SCAN_CONTEXT=true

# Extract data files from the data image
FROM python:3.15-bookworm AS data-stage
COPY --from=ghcr.io/astral-sh/uv:python3.14-bookworm /usr/local/bin/uv /usr/local/bin/uvx /usr/local/bin/
WORKDIR /app

# The data scripts only check that this variable is set, not its value. A constant keeps the
# (slow) data compilation cached across commits, unlike the real commit sha.
ENV GIT_COMMIT_SHA=docker
ENV UV_LINK_MODE=copy
ENV UV_COMPILE_BYTECODE=1
ENV UV_PROJECT_ENVIRONMENT=/usr/local

# install runtime dependencies (no dev group, no project install)
COPY pyproject.toml uv.lock .python-version ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# collect data
COPY data/sources/ sources/
COPY data/external/ external/
COPY data/processors/ processors/
COPY data/*.py ./
COPY data/translations.yaml translations.yaml

COPY data/output output

RUN python3 compile.py \
    && test -f "./output/status_data.json" \
    && test -f "./output/status_data.parquet" \
    && test -f "./output/search_data.parquet" \
    && test -f "./output/api_data.json" \
    && test -f "./output/alias_data.parquet" \
    && test -f "./output/locations.parquet" \
    && test -f "./output/location_details.parquet"
RUN cp external/results/public_transport.parquet output/public_transport.parquet \
    && cp -r sources/img/* output \
    && cp -r output/maps/site_plans output/maps/roomfinder \
    && cp -r output/maps/overlays output/maps/overlay

FROM    rust:1.100.1-alpine AS compiler

# to ache the build this line inludes all the dependencies all servers need
# this is not an issue since we copy the generated binary to a more minimal envornment
# Descriptions:
# - musl-dev is needed for musl to compile the binary
# - mold is used to link faster
# - I somehow could not get openssl to cooperate => we are continuing with libpq-dev
# - clang is needed for rustls to use the aws' fips complient library
RUN     apk --update add --quiet --update-cache --no-cache musl-dev libpq-dev mold clang

WORKDIR /compiler
ENV     USER=root
ENV     RUSTFLAGS="-C target-feature=-crt-static -C link-arg=-fuse-ld=mold"
# since our builds are from-scratch, we don't need incremental compliation here
ENV     CARGO_INCREMENTAL=0
# crates.io downloads occasionally drop mid-transfer on CI runners ("unexpected
# eof while reading"), failing the whole image build. Cargo's default of 3
# retries is not enough under that flakiness, so retry harder.
ENV     CARGO_NET_RETRY=10
# HTTP/2 multiplexing pools many crate downloads onto a single connection, so a
# single libcurl framing error (CURLE_HTTP2 / "Send failure: Connection reset by
# peer") tears down every in-flight transfer and CARGO_NET_RETRY can't recover.
# Forcing HTTP/1.1 trades parallelism for one independent connection per crate.
ENV     CARGO_HTTP_MULTIPLEXING=false
# possible values "release"|"debug"
ARG     PROFILE=release
ENV     PROFILE=${PROFILE}

COPY    Cargo.* ./
COPY    server/Cargo.* ./server/
COPY    motis-openapi-progenitor/Cargo.* ./motis-openapi-progenitor/
COPY    server/.sqlx server/.sqlx
COPY    server/sqlx.toml server/sqlx.toml
COPY    motis-openapi-progenitor/src motis-openapi-progenitor/src
COPY    motis-openapi-progenitor/README.md motis-openapi-progenitor/README.md
COPY    server/src server/src
COPY    server/migrations server/migrations

ARG     GIT_COMMIT_SHA=development
ENV     GIT_COMMIT_SHA=${GIT_COMMIT_SHA}

# The target directory and the registry are cache mounts, not layers. A layer is rebuilt in full
# whenever Cargo.lock changes, while cargo only rebuilds the crates that changed. In CI,
# _docker-build.yml saves these mounts to the Actions cache. The ids must match the cache-map there.
# The touch rebuilds our own crates even when the restored artifacts are newer than the checkout.
# The binary is copied out because the mount is not part of the image.
RUN     --mount=type=cache,id=navigatum-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
        --mount=type=cache,id=navigatum-cargo-target,target=/compiler/target,sharing=locked \
        touch server/src/main.rs motis-openapi-progenitor/src/lib.rs \
        && if [ $PROFILE == "release" ]; then cargo build --release --locked; else cargo build --locked; fi \
        && cp target/${PROFILE}/navigatum-server /compiler/navigatum-server


# RUN
FROM alpine:3.25 AS production-stage

# Copy all static files from the data image (images, maps, sitemaps, data files)
COPY    --from=data-stage /app/output/ /cdn

ARG     GIT_COMMIT_SHA=development
ENV     GIT_COMMIT_SHA=${GIT_COMMIT_SHA}
# possible values "release"|"debug"
ARG     PROFILE=release
ENV     PROFILE=${PROFILE}
ENV     RUST_BACKTRACE=1

RUN     apk update --quiet \
     && apk add --quiet --no-cache libgcc tini curl libpq-dev git

# add `navigatum-*` to the `/bin` so we can run it from anywhere and it's easy to find.
COPY    --from=compiler /compiler/navigatum-server /bin/

# after this point, we don't need the root user anymore
RUN    adduser -D navigatum \
     && mkdir -p /home/navigatum \
     && chown -R root:root /cdn/ \
     && chmod -R 555 /cdn/ \
     && chown -R navigatum:navigatum /home/navigatum
WORKDIR /home/navigatum
USER    navigatum

ENTRYPOINT ["tini", "--"]

HEALTHCHECK CMD curl --fail localhost:3003/api/status || exit 1
CMD     ["/bin/navigatum-server"]
