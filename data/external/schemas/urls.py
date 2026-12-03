import dataframely as dy
import polars as pl


class UrlsSchema(dy.Schema):
    """Shape shared by `urls_de.parquet` and `urls_en.parquet`."""

    key = dy.String(nullable=False, primary_key=True)
    url = dy.String(nullable=True)
    text = dy.String(nullable=True)
    # Lists keep their order in `position`, as a plain table has no row order.
    position = dy.Int32(nullable=False, primary_key=True, min=0)

    @dy.rule()
    def key_non_empty(cls) -> pl.Expr:
        """`key` must be a non-empty entry id."""
        return pl.col("key").str.strip_chars().str.len_chars() > 0
