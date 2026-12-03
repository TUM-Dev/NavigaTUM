import dataframely as dy
import polars as pl


class LocationImagesSchema(dy.Schema):
    key = dy.String(nullable=False, primary_key=True)
    name = dy.String(nullable=True)
    author_url = dy.String(nullable=True)
    author_text = dy.String(nullable=True)
    source_url = dy.String(nullable=True)
    source_text = dy.String(nullable=True)
    license_url = dy.String(nullable=True)
    license_text = dy.String(nullable=True)
    # Lists keep their order in `position`, as a plain table has no row order.
    position = dy.Int32(nullable=False, primary_key=True, min=0)

    @dy.rule()
    def key_non_empty(cls) -> pl.Expr:
        """`key` must be a non-empty entry id."""
        return pl.col("key").str.strip_chars().str.len_chars() > 0
