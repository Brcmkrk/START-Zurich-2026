"""Finding 12 (BAG links): every citation of an official document should link to the URL that the data pack's own
source row gives for it. 04_Sources_metadata.xlsx, sheet Sources, column "Source URL", rows D01-D05; its Notes sheet
says the official documents are unchanged copies of the publisher's files and "the URL is the original source".
API design choice with no clinical source. Needs the data pack (DATAPACK_DIR); skipped without it."""
import json
import os

import pytest

import navigator.server as server
from navigator.canton import _read_xlsx, default_table

DOCS = ("D01", "D02", "D03", "D05")
VACCINES = ["influenza", "covid19", "tbe", "herpes_zoster", "dtp_booster", "pneumococcal", "meningococcal_acwy", "rsv"]


def _metadata_urls() -> dict:
    d = os.environ.get("DATAPACK_DIR")
    p = os.path.join(d or "", "04_Sources_metadata.xlsx")
    if not d or not os.path.exists(p):
        pytest.skip("needs DATAPACK_DIR with 04_Sources_metadata.xlsx")
    rows = _read_xlsx(p)["Sources"]
    head = rows[0]
    i_id, i_url = head.index("ID"), head.index("Source URL")
    return {r[i_id]: r[i_url] for r in rows[1:] if len(r) > i_url}


def _cited_urls(monkeypatch) -> dict:
    table = default_table()
    if table is None:
        pytest.skip("needs DATAPACK_DIR with 02_Cantonal_table.xlsx")
    monkeypatch.setattr(server, "TABLE", table)
    seen: dict = {}

    def walk(o):
        if isinstance(o, dict):
            if "doc_id" in o and "url" in o:
                # a PDF link may open at the cited page (#page=N): the document is the part before the anchor
                url, _, frag = o["url"].partition("#")
                assert not frag or frag == f"page={o['page']}", o
                seen.setdefault(o["doc_id"], set()).add(url)
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    patients = [
        # 76-year-old: plan (D01), OKP reference (D02), reform commentary (D03) and RSV bulletin (D05) all cited
        dict(canton="ZH", age_years=76, immunodeficiency="none", conditions=[], pregnant=False,
             vaccination_record_available=True, nursing_home_resident=False, contact_with_risk_persons=False,
             stays_in_tbe_area=True, dt_basic_complete=True, history=[]),
        dict(canton="BE", age_years=60, immunodeficiency="moderate", conditions=[], pregnant=False,
             vaccination_record_available=True, nursing_home_resident=False, contact_with_risk_persons=False,
             stays_in_tbe_area=True, dt_basic_complete=True, history=[]),
    ]
    for p in patients:
        code, out = server.handle("POST", "/api/decide",
                                  json.dumps({"patient": p, "vaccines": VACCINES, "language": "de"}).encode())
        assert code == 200, out
        walk(out)
    return seen


@pytest.mark.parametrize("doc", DOCS)
def test_citation_url_is_the_source_row_url(doc, monkeypatch):
    expected = _metadata_urls()[doc]
    cited = _cited_urls(monkeypatch)
    assert doc in cited, f"{doc} is never cited by these requests"
    assert cited[doc] == {expected}, f"{doc} cited with {sorted(cited[doc])}, source row gives {expected}"
