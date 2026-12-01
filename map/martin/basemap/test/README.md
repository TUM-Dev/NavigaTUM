# Basemap layer tests

These files test what `../shortbread.yaml` makes of OSM objects, with [`martin test`](https://github.com/maplibre/martin/blob/main/docs/content/martin-test.md).

- `examples.osm`: the OSM objects to test with, one example each, named by the comment above it.
  martin reads only PBF, so the tests convert it first.
- `ocean.zip`: one square in the Atlantic, laid out like the [ocean polygons](https://osmdata.openstreetmap.de/data/water-polygons.html).
- `shortbread.spec.yaml`: the `martin test` spec, one case per path through the layers, written by `martin test generate`.

Run every command from the repository root, with [osmium](https://osmcode.org/osmium-tool/) and martin on the `PATH`:

```bash
osmium cat map/martin/basemap/test/examples.osm -o /tmp/examples.osm.pbf --overwrite
export OSM_PBF=/tmp/examples.osm.pbf OCEAN_ZIP=map/martin/basemap/test/ocean.zip
```

## Run the tests

```bash
martin test run --config map/martin/basemap/shortbread.yaml map/martin/basemap/test/shortbread.spec.yaml
```

## Update the spec after a change to the layers

```bash
martin test generate --config map/martin/basemap/shortbread.yaml --output map/martin/basemap/test/shortbread.spec.yaml
```

In a terminal, it opens a review of the changed cases. Pass `--accept` to take them all.
A row the new cases cover can leave an older case without a path, so run it again until it says the spec is up to date.

## Add an example

Add the object to `examples.osm` with an unused id and a comment naming it, convert the file, and update the spec as
above. `generate` reports the paths that still have no row, which are the examples worth adding.
Ways need their nodes in the file, and nodes come before ways, and ways before relations.
