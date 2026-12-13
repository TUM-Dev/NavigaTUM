# /// script
# requires-python = ">=3.12"
# dependencies = ["osmium>=4.0"]
# ///
"""
Writes `garching-mi.osm.pbf`: the `ref:tum` tagged rooms of building 5601, from an OpenStreetMap extract.

Usage: uv run tests/fixtures/extract-osm.py oberbayern-latest.osm.pbf
"""

import sys
from pathlib import Path

import osmium

source = sys.argv[1]
target = Path(__file__).with_name("garching-mi.osm.pbf")

with osmium.BackReferenceWriter(str(target), ref_src=source, overwrite=True) as writer:
    for obj in osmium.FileProcessor(source, osmium.osm.WAY | osmium.osm.RELATION).with_filter(
        osmium.filter.KeyFilter("ref:tum")
    ):
        if obj.tags["ref:tum"].startswith("5601."):
            writer.add(obj)
