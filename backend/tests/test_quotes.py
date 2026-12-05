import pytest
from navigator import sources, quotes

CITES = {k: v for k, v in vars(sources).items() if isinstance(v, sources.Cite)}


@pytest.mark.skipif(quotes.datapack_dir() is None, reason="DATAPACK_DIR not set")
@pytest.mark.parametrize("name", sorted(CITES))
def test_quote_is_verbatim_on_page(name):
    ok, msg = quotes.check(CITES[name])
    assert ok, f"{name}: {msg}"
