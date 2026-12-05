import pytest
from navigator import sources, quotes

CITES = {k: v for k, v in vars(sources).items() if isinstance(v, sources.Cite)}
# the same passage in the French plan (sources.LOCAL_FR), checked on its own page of BAG_Plan_de_vaccination_2026_FR.pdf
LOCAL = sorted((k, lang) for k, c in CITES.items() for lang in quotes.LOCAL_LANGS if c.local(lang))


@pytest.mark.skipif(quotes.datapack_dir() is None, reason="DATAPACK_DIR not set")
@pytest.mark.parametrize("name", sorted(CITES))
def test_quote_is_verbatim_on_page(name):
    ok, msg = quotes.check(CITES[name])
    assert ok, f"{name}: {msg}"


@pytest.mark.skipif(quotes.datapack_dir() is None, reason="DATAPACK_DIR not set")
@pytest.mark.parametrize("name,lang", LOCAL)
def test_local_quote_is_verbatim_on_page(name, lang):
    ok, msg = quotes.check(CITES[name], lang)
    assert ok, f"{name} ({lang}): {msg}"


def test_french_passages_are_registered():
    assert len([k for k, lang in LOCAL if lang == "fr"]) == len([c for c in CITES.values() if c.doc_id == "D01"])
