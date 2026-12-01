# Basemap layer tests

These files test what `../shortbread.yaml` makes of OSM objects, with [`martin test`](https://github.com/maplibre/martin/blob/main/docs/content/martin-test.md).

- `planetiler-examples.spec.yml`: the examples of our former Planetiler profile, unchanged.
- `navigatum-examples.spec.yml`: examples of the parts of `shortbread.yaml` the first file does not reach, in Planetiler's spec format.
  Each expects what our former Planetiler profile made of it, except where a comment marks an intended change.
- `examples.osm.pbf` and `ocean.zip`: one OSM object per example of both files, and the ocean example as a shapefile, written by `spec_examples.py write`.
- `shortbread.spec.yaml`: the `martin test` spec of `shortbread.yaml` on these files, written by `martin test generate`.

Run every command from the repository root.

## Run the tests

```bash
export OSM_PBF=map/martin/basemap/test/examples.osm.pbf OCEAN_ZIP=map/martin/basemap/test/ocean.zip
martin test run --config map/martin/basemap/shortbread.yaml map/martin/basemap/test/shortbread.spec.yaml
```

The spec has one case per path through the layers, so it does not cover every example: a value in an `in` list or a
plain boolean attribute is no path of its own.
To compare every example with what it expects:

```bash
uv run --no-project --with osmium --with pyyaml --with pyshp python -I map/martin/basemap/test/spec_examples.py check
```

It exits with 1 when an example differs other than `INTENDED` in `spec_examples.py` says.
Pass `--martin <path>` to use another martin binary.

## Update the spec after a change to the layers

```bash
export OSM_PBF=map/martin/basemap/test/examples.osm.pbf OCEAN_ZIP=map/martin/basemap/test/ocean.zip
martin test generate --config map/martin/basemap/shortbread.yaml --output map/martin/basemap/test/shortbread.spec.yaml
```

In a terminal, it opens a review of the changed cases. Pass `--accept` to take them all.
A row the new cases cover can leave an older case without a path, so run it again until it says the spec is up to date.

## Add an example

1. Add it at the end of `navigatum-examples.spec.yml`, so the OSM ids of the other examples stay as they are.
2. Write its expected output. Where the former profile still describes what we want, check it with Planetiler:

   ```bash
   git show e101aa8b:map/planetiler/shortbread_custom.yml \
     | sed 's#^examples: .*#examples: navigatum-examples.spec.yml#' > map/martin/basemap/test/planetiler.yml
   java -jar planetiler.jar verify map/martin/basemap/test/planetiler.yml
   rm map/martin/basemap/test/planetiler.yml
   ```

   It fails only the examples marked as intended changes.
3. Update the fixture, then the spec as above:

```bash
uv run --no-project --with osmium --with pyyaml --with pyshp python -I map/martin/basemap/test/spec_examples.py write
```
