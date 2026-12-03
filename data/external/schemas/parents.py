import dataframely as dy
import polars as pl


class ParentsSchema(dy.Schema):
    key = dy.String(nullable=False, primary_key=True)
    id = dy.String(nullable=True)
    # The German name; `name_en` was added later, so the column keeps its name.
    name = dy.String(nullable=True)
    # Lists keep their order in `position`, as a plain table has no row order.
    position = dy.Int32(nullable=False, primary_key=True, min=0)
    name_en = dy.String(nullable=True)
    type = dy.String(nullable=True)

    @dy.rule()
    def key_non_empty(cls) -> pl.Expr:
        """`key` must be a non-empty entry id."""
        return pl.col("key").str.strip_chars().str.len_chars() > 0
