# The build context is `map/` (not `map/martin/`): the indoor builder needs `osm2pgsql/style.lua`.

# One version for the indoor builder's `martin cp` and the server image, so tiles and server never drift apart.
# Keep in sync with render-e2e.sh and compose.builder.yml (enforced by the martin-version-in-sync pre-commit hook;
# Renovate bumps all three together).
# renovate: datasource=github-releases depName=maplibre/martin extractVersion=^martin-v(?<version>.+)$
ARG MARTIN_VERSION=2.1.0

# -- indoor tiles --
# Throwaway builder: runs a PostGIS server, ingests the OSM extract with osm2pgsql, and bulk-renders
# one `indoor_level_<L>.mbtiles` per floor. Only the mbtiles reach the final image.
FROM postgis/postgis:18-3.6 AS build-base
RUN apt-get update && \
    apt-get install --no-install-recommends --yes ca-certificates wget osm2pgsql sqlite3 && \
    rm -rf /var/lib/apt/lists/*

FROM build-base AS indoor-builder
ARG MARTIN_VERSION
RUN wget -q -O /tmp/martin.tar.gz "https://github.com/maplibre/martin/releases/download/martin-v${MARTIN_VERSION}/martin-x86_64-unknown-linux-musl.tar.gz" && \
    tar -xzf /tmp/martin.tar.gz -C /usr/local/bin martin && \
    rm /tmp/martin.tar.gz
# CI passes the commit SHA, so every CI build downloads a fresh extract and re-ingests it. A URL `ADD`
# would revalidate against geofabrik instead, but BuildKit fails on its 304 responses ("invalid not-modified ETag").
# Local builds reuse the cached extract; pass `--build-arg GIT_COMMIT_SHA=$(date +%s)` to refresh it.
ARG GIT_COMMIT_SHA=local
RUN echo "extract for ${GIT_COMMIT_SHA}" && \
    mkdir -p /data && \
    base="https://download.geofabrik.de/europe/germany/bayern/oberbayern/oberbayern" && \
    now="$(date +%s)" && \
    { wget -nv --tries=3 --timeout=30 -O /data/extract.osm.pbf "${base}-latest.osm.pbf" \
      || wget -nv --tries=3 --timeout=30 -O /data/extract.osm.pbf "${base}-$(date -u -d "@$((now - 86400))" +%y%m%d).osm.pbf" \
      || wget -nv --tries=3 --timeout=30 -O /data/extract.osm.pbf "${base}-$(date -u -d "@$((now - 172800))" +%y%m%d).osm.pbf"; }
COPY osm2pgsql/ /map/osm2pgsql/
COPY martin/indoor/build.sh /map/martin/indoor/build.sh
RUN /map/martin/indoor/build.sh ingest /data/extract.osm.pbf

FROM indoor-builder AS indoor-renderer
COPY martin/indoor/ /map/martin/indoor/
RUN /map/martin/indoor/build.sh render /out

# Prepare assets outside the shell-free runtime image.
FROM build-base AS assets
RUN apt-get update && \
    apt-get install --no-install-recommends --yes unzip && \
    rm -rf /var/lib/apt/lists/*

# -- fonts --
RUN wget -q -O /tmp/roboto-android.zip https://github.com/googlefonts/roboto/releases/download/v2.138/roboto-android.zip && \
    mkdir -p /map/fonts/ && \
    unzip -q /tmp/roboto-android.zip -d /map/fonts/ && \
    rm /tmp/roboto-android.zip
# MapLibre's default text-font. Clients that set none (the campus app's markers) get 404s without it.
RUN wget -q -O /map/fonts/NotoSans-Regular.ttf https://raw.githubusercontent.com/notofonts/notofonts.github.io/28b15b4b43b7bed62b5cf6e6b0b5ff5846270535/fonts/NotoSans/hinted/ttf/NotoSans-Regular.ttf && \
    echo "478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823  /map/fonts/NotoSans-Regular.ttf" | sha256sum -c -

# -- sprites --
RUN wget -q -O /tmp/sprites_maki.zip https://github.com/mapbox/maki/zipball/28e2a3602e4bde033a1dd388e86e9c117b425e34 && \
    mkdir -p /map/sprites/maki/ && \
    unzip -q /tmp/sprites_maki.zip -d /tmp/sprites && \
    rm /tmp/sprites_maki.zip && \
    mv /tmp/sprites/mapbox-maki-*/icons/* /map/sprites/maki/ && \
    rm -fr /tmp/sprites/

# -- runtime --
# Only the `-full` image renders styles. Like all of martin 2's x86_64 builds, it needs an x86-64-v3 (AVX2) CPU.
FROM ghcr.io/maplibre/martin:${MARTIN_VERSION}-full
COPY --from=assets /map/fonts/ /map/fonts/
COPY --from=assets /map/sprites/maki/ /map/sprites/maki/
COPY ./martin/sprites/navigatum/ /map/sprites/navigatum/

# -- data --
COPY --from=indoor-renderer /out/ /indoor/

# -- styles --
COPY ./martin/styles /map/styles/
COPY ./martin/config.yaml /map/config.yaml
COPY ./martin/landcover/*.pmtiles /map/landcover/

CMD ["--config", "/map/config.yaml"]
