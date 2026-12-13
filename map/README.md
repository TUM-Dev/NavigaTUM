# Tileserver-maps

This folder contains the configuration of how vector tiles server for NavigaTUM.

## Getting started

As a basis of generating images it is important to have a tileset (`output.pmtiles`) and a style:
- The style is a JSON file that defines how the map should look like.
- The tileset is a [PMTiles](https://docs.protomaps.com/pmtiles/) archive of [MLT](https://github.com/maplibre/maplibre-tile-spec) tiles that contains the map data.

A tileserver takes these two components and produces a variety of
formats ([MVT](https://github.com/mapbox/vector-tile-spec), png, webp, json, etc.) for the frontend.

### Edit the style

You cannot currently preview the style in our tileserver martin
(see [martin#1120](https://github.com/maplibre/martin/issues/1120)).
Therefore, for editing the style we use [Maputnik](https://github.com/maputnik/editor).
It is a web-based editor for Maplibre styles.
You can use it to edit the style and see the changes live.

To run maputnik, you can either

- use the [instance hosted on github](https://maputnik.github.io/)
- as an alternative, you can run
  ```bash
  docker run -it --rm --pull always -p 8888:8888 maputnik/editor:latest
  ```

Our style can be found here and can either be "Load[ed] from Url" or uploaded into maputnik manually:

```
https://raw.githubusercontent.com/TUM-Dev/NavigaTUM/refs/heads/main/map/martin/navigatum-basemap.json
```

| Step 1                                                                                         | Step 2                                                                                              |
|------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------|
| ![Where in Maputnik to click to import a style](/resources/documentation/maputnik-import1.png) | ![Where in Maputnik to click then to import a style](/resources/documentation/maputnik-import2.png) |

### Generate your own tiles

Sadly tilesets are really large, so because of limited bandwidth and storage space we can't provide one for everyone.
You can generate your own from [OpenStreetMap data](https://www.openstreetmap.org/copyright) with
[`martin cp --mode bulk`](https://maplibre.org/martin/martin-generate/) and our layer configuration
[`martin/basemap/shortbread.yaml`](./martin/basemap/shortbread.yaml).
[`martin/basemap/build.sh`](./martin/basemap/build.sh) downloads the extract and the
[ocean polygons](https://osmdata.openstreetmap.de/data/water-polygons.html) and runs it.

It needs the martin release named in [`martin/Dockerfile`](./martin/Dockerfile) on your `PATH`
([releases](https://github.com/maplibre/martin/releases)). From the root of the repository:

```bash
# Bavaria: about 2 minutes and 9 GB of memory on 24 threads.
AREA=europe/germany/bayern BBOX=8.97,47.22,14.10,50.57 \
  map/martin/basemap/build.sh map/output.pmtiles
```

Set `BBOX` to the extract's bounds, since the ocean polygons otherwise make it render the whole world at low zooms.
`AREA=planet` (no `BBOX`) is what production builds, through `compose.builder.yml`.

### Serve the tileset

After generating `output.pmtiles` you can serve it with a tileserver.
We use [martin](https://github.com/maplibre/martin) for this, but there are other ones out there.
This may be one optimisation point in the future.

From the root of the repository, run:

```bash
docker compose -f compose.local.yml up --build
```

> [!TIP]
> For developing which data lands in the style, it can be helpful to run martin locally:
> ```bash
> docker run -p 3000:3000 --rm --user=$UID -it -v "$(pwd)/map":/data \
> ghcr.io/maplibre/martin:latest \
> /data/output.pmtiles
> ```

### Fonts + Sprites for martin

Due to licencing reasons, we cannot directly include the fonts and sprites we use in the project.
You can download them via

```bash
sh ./martin/setup.sh
```

> [!TIP]
> This is already automatically configured in the docker compose file. No need to do extra work

### Adding additional data

To add data to the tileset, add or change a layer in [`martin/basemap/shortbread.yaml`](./martin/basemap/shortbread.yaml).
Its keys are described in martin's documentation of [OpenStreetMap sources](https://maplibre.org/martin/sources-osm/)
and [layers](https://maplibre.org/martin/sources-pg-layers/).
Any tag a layer reads must also be listed under `tags`.

[`martin/basemap/test`](./martin/basemap/test/README.md) holds an example per feature and the spec of what each
becomes. CI fails when the output changes; the README there shows how to review and accept a change.

## Indoor data (osm2pgsql)

The indoor overlay is a separate pipeline from the basemap above. `osm2pgsql` reads the
OpenStreetMap extract through [`osm2pgsql/style.lua`](./osm2pgsql/style.lua) into Postgres tables
(`rooms`, `pois`, `doors`, `entrances`, `indoor_ways`). Production does not serve these tables live. The
`indoor-builder` stage of [`martin/Dockerfile`](./martin/Dockerfile) starts a throwaway PostGIS
server, imports the Oberbayern extract ([`martin/indoor/build.sh`](./martin/indoor/build.sh)), and
runs `martin cp --mode bulk` once per floor (the levels of `FLOOR_LEVELS` in `FloorControl.ts`) via
[`martin/indoor/generate.sh`](./martin/indoor/generate.sh). That writes `indoor_level_<L>.mbtiles`
with the `indoor_rooms`, `indoor_walls`, `indoor_doors`, `indoor_entrances`, and `indoor_pois` layers, which the final
image bakes in at `/indoor`. The webclient switches the `indoor` source between `indoor_level_<L>`
when the floor changes. Bulk mode only renders plain tables, so
[`martin/indoor/prepare.sql`](./martin/indoor/prepare.sql) first linearises curved rooms, cuts
doors out of the walls, and keeps only the entrances of indoor-mapped buildings. The image build needs the repository's `map/` directory as its context:
`docker build -f map/martin/Dockerfile map`. The build ingests the extract that
[`martin/osm-extract.sha256`](./martin/osm-extract.sha256) pins, downloaded from the repository's `osm-extracts` release
and checked against the pin, so no replication has to keep running and builds only re-ingest when the pin changes.
The weekly data update runs [`martin/pin-osm-extract.sh`](./martin/pin-osm-extract.sh), which keeps the entrances and
the `indoor`/`level`-tagged features of geofabrik's newest Oberbayern extract (everything
[`osm2pgsql/style.lua`](./osm2pgsql/style.lua) imports, about 3.5 MB instead of 250 MB), uploads them to that release
and pins them. The
osm2pgsql import in [`compose.data.yml`](/compose.data.yml) and `osm2pgsql-init` in `compose.yml`
remain only for the server's `ref:tum` coordinate override.

Every poi row carries an `indoor` discriminator (`toilet`, `shower`, `elevator`, `auditorium`,
`room`, …) instead of a separate category column. POIs are ingested from all three OSM geometries:

- **ways and relations** contribute a label point (pole of inaccessibility, or centroid for
  elevators).
- **nodes** contribute a point with a synthesized `area` of `0`. A bare `amenity=toilets` /
  `amenity=shower` node (no `room=` tag) is normalized to `indoor='toilet'` / `'shower'`, but only
  when it carries indoor context (an `indoor=*` or `level=*` tag) so stray outdoor amenities are
  not pulled in.

The `pois` table uses `any` ids (`osm_type` + `osm_id`) rather than an area table, because the area
id type cannot store node ids.

### Filtering on `/map`

The webclient `/map` page does not change the shared style. Its filter panel highlights a category
by dimming everything else: selecting the "WCs" filter fades the non-matching POI icons, labels, and
room fills (via runtime `setPaintProperty`) while keeping `indoor='toilet'`/`'shower'` features
vibrant. The filters live in `FILTER_REGISTRY` (`webclient/app/composables/mapLayers.ts`); each maps
to the `indoor` values it keeps vibrant, so a new filter is one more `FilterDef`. Because this reads
the existing `indoor_pois` source, it needs no style or tile-server change to ship. Every `indoor_level_<L>` tileset carries the same layers and properties, so a new property needs one more entry in [`martin/indoor/config.template.yaml`](./martin/indoor/config.template.yaml).
