"""Sources a pharmacist can read and trust: French passages in a French answer, no product names in any answer text,
no empty source card, and a pack change the engine notices (rules_version, start-up source check, held verdicts)."""
import os, re, shutil, zipfile

import pytest

from navigator import engine, i18n, quotes, server, sources as S
from navigator.quotes import norm

REGISTRY = S.registry()
D01 = {k: c for k, c in REGISTRY.items() if c.doc_id == "D01"}
PACK = os.environ.get("DATAPACK_DIR")
needs_pack = pytest.mark.skipif(quotes.datapack_dir() is None, reason="DATAPACK_DIR not set")
needs_text = pytest.mark.skipif(quotes.datapack_dir() is None or quotes.extractor() is None,
                                reason="needs the data pack and pdftotext or pypdf")

# Product names from the Swiss market (facts._P and the plan's own text); none may reach an answer.
BRANDS = ("Shingrix Shringrix Zostavax Abrysvo Arexvy mResvia Beyfortus Synagis Boostrix Adacel Covaxis Repevax Revaxis "
          "Comirnaty Corminaty Spikevax Nuvaxovid Prevenar Vaxneuvance Apexxnar Capvaxive Pneumovax Menveo Nimenrix "
          "MenQuadfi Encepur Ticovac Vaxigrip Efluelda Fluarix Influvac Flucelvax Fluad").split()
BRAND = re.compile(r"\b(" + "|".join(BRANDS) + r")", re.I)

CASES = [  # (patient, vaccines): the cases the audit named, plus one per vaccine family
    ({"canton": "GE", "age_years": 30, "pregnant": True, "pregnancy_week": 33, "due_date": "2027-01-20",
      "immunodeficiency": "none", "conditions": [], "vaccination_record_available": True}, None),
    ({"canton": "ZH", "age_years": 70, "immunodeficiency": "none", "conditions": [], "vaccination_record_available": True,
      "nursing_home_resident": False}, ["herpes_zoster", "influenza", "pneumococcal", "covid19"]),
    ({"canton": "BE", "age_years": 45, "immunodeficiency": "moderate", "conditions": ["hiv"]}, ["influenza", "herpes_zoster"]),
    ({"canton": "VD", "age_years": 52, "immunodeficiency": "severe"}, None),
    ({"canton": "BS", "age_years": 28, "pregnant": True, "pregnancy_week": 20, "immunodeficiency": "none",
      "conditions": [], "vaccination_record_available": True}, ["dtp_booster", "influenza", "covid19"]),
    ({"canton": "TI", "age_years": 40, "stays_in_tbe_area": True}, ["tbe", "dtp_booster", "meningococcal_acwy"]),
]


def _decide(patient, vaccines, lang, table):
    p = dict(patient)
    if "conditions" in p and p["conditions"]:
        known = {c["code"] for c in engine.meta(table)["conditions"]}
        p["conditions"] = [c for c in p["conditions"] if c in known]
    return engine.decide({"patient": p, "vaccines": vaccines, "language": lang}, table)


def _citations(x):
    if isinstance(x, dict):
        if "doc_id" in x and "quote" in x:
            yield x
        for v in x.values():
            yield from _citations(v)
    elif isinstance(x, list):
        for v in x:
            yield from _citations(v)


def _texts(x):
    if isinstance(x, str):
        yield x
    elif isinstance(x, dict):
        for v in x.values():
            yield from _texts(v)
    elif isinstance(x, (list, tuple)):
        for v in x:
            yield from _texts(v)


@pytest.fixture(params=["synth", "pack"])
def table(request, synth_table):
    if request.param == "pack":
        return request.getfixturevalue("pack_table")
    return synth_table


# ---- rank 13: the French plan passage next to each plan citation ----------------------------------------------------
def test_every_plan_citation_has_its_french_passage():
    missing = [k for k, c in D01.items() if not (c.quote_fr and c.page_fr)]
    assert not missing, f"D01 citations without a French passage: {missing}"
    assert set(S.LOCAL_FR) <= set(D01), "LOCAL_FR names a citation that is not a D01 citation"


# a French passage says the same numbers as the German one; these differ in wording only
NUMBER_WORDING = {
    "D01_DT_65": "the French passage includes the sentence before it, which names the 10-year interval from 65",
    "D01_DT_T4_SERO": "'4 Wochen' is written 'quatre semaines'",
    "D01_PERT_PREG": "'1 Dosis' is written 'une dose'",
}


@pytest.mark.parametrize("name", sorted(D01))
def test_french_passage_states_the_same_numbers(name):
    if name in NUMBER_WORDING:
        pytest.skip(NUMBER_WORDING[name])
    c = D01[name]
    nums = lambda s: sorted(re.findall(r"\d+", s))
    assert nums(c.quote) == nums(c.quote_fr), f"{name}: {c.quote!r} vs {c.quote_fr!r}"


@needs_text
@pytest.mark.parametrize("name", sorted(D01))
def test_french_passage_is_verbatim_on_its_page(name):
    st, msg = quotes.status(D01[name], "fr")
    assert st == "ok", f"{name} (fr): {msg}"


def test_french_answer_carries_the_french_passage(synth_table):
    p, v = CASES[1]
    de, fr, en = (_decide(p, v, lg, synth_table) for lg in ("de", "fr", "en"))
    fr_cites = [c for c in _citations(fr) if c["doc_id"] == "D01"]
    assert fr_cites
    for c in fr_cites:
        assert c["quote_local"] == REGISTRY[next(k for k, x in D01.items() if x.quote == c["quote"])].quote_fr
        assert c["page_local"] and c["doc_local"]["doc_id"] == "D01_FR"
        assert c["doc_local"]["title"] == "Plan de vaccination suisse 2026"
        assert c["doc_local"]["version"] == "Février 2026"
        assert c["doc_local"]["url"].endswith(f"#page={c['page_local']}")
    for other in (de, en):
        assert not [c for c in _citations(other) if "quote_local" in c]
    # the original citation is the same in every language: DE/FR agreement compares doc_id, page and section
    strip = lambda d: [{k: v for k, v in c.items() if not k.endswith("_local")} for c in _citations(d)]
    assert strip(de) == strip(fr) == strip(en)


def test_french_edition_is_registered_with_the_official_url():
    s = S.SOURCES["D01_FR"]
    assert s["file"] == "BAG_Plan_de_vaccination_2026_FR.pdf" and s["edition_of"] == "D01"
    assert s["url"].startswith("https://www.bag.admin.ch/dam/fr/") and s["url"].endswith(".pdf")
    assert "D01_FR" in [x["doc_id"] for x in engine.meta()["sources"]]


# ---- rank 11: no product names, no empty source cards, whole passages ------------------------------------------------
def test_brand_pattern_catches_a_brand():
    assert BRAND.search("1 Dosis Abrysvo") and BRAND.search("(Shingrix®)") and not BRAND.search("RSV-Impfstoff")


def test_no_product_name_in_any_display_text():
    hits = [(name, t) for name in dir(i18n) if name.isupper() for t in _texts(getattr(i18n, name)) if BRAND.search(t)]
    assert not hits, hits


def test_no_product_name_in_any_quoted_passage():
    hits = [(k, t) for k, c in REGISTRY.items() for t in (c.quote, c.quote_fr) if t and BRAND.search(t)]
    assert not hits, hits


def test_maternal_rsv_answer_names_no_product(table):
    for lang in ("de", "fr", "en"):
        d = _decide(CASES[0][0], ["rsv"], lang, table)
        rec = d["vaccines"][0]["recommended"]
        assert rec["rule_id"].startswith("rsv.") and not BRAND.search(rec["reason"]), rec["reason"]
        assert not [t for t in _texts(d) if BRAND.search(t)]
    assert "RSV-Impfstoffs für Schwangere" in i18n.text("rsv_maternal", "de", {"week": "33+3"})


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_every_citation_in_an_answer_has_a_passage(table, lang):
    for patient, vaccines in CASES:
        d = _decide(patient, vaccines, lang, table)
        # the synthetic test table leaves its row cells empty; a real table row always has them
        empty = [(c["doc_id"], c["section"]) for c in _citations(d)
                 if not c["quote"].strip() and "synthetic" not in (c["section"] or "")]
        assert not empty, (patient, empty)
        assert not [t for t in _texts(d) if BRAND.search(t)]


def test_doctor_cases_card_shows_the_table_cell_and_its_source():
    c = S.T01_DOCTOR_CASES.to_json()
    assert c["quote"].startswith("Immunodeficiency; unknown vaccination status") and c["quote"].endswith("mpox.")
    assert "National_2027" in c["section"] and c["url"].startswith("https://www.bag.admin.ch/")


@needs_pack
def test_doctor_cases_quote_is_the_table_cell():
    assert quotes.status(S.T01_DOCTOR_CASES) == ("ok", "ok")


def test_plan_passages_are_whole_rules():
    assert "ab dem 2. Trimenon (13. SSW) empfohlen" in S.D01_PERT_PREG.quote
    assert "bis 14 Tage vor Geburtstermin nachgeholt" in S.D01_PERT_PREG.quote
    assert "Immundefizienz (wie zum Beispiel HIV-Infektion" in S.D01_FLU_CHRONIC.quote
    assert "un déficit immunitaire (p. ex. infection VIH" in S.D01_FLU_CHRONIC.quote_fr


# ---- elision: it may hide a product name and nothing else -------------------------------------------------------------
def test_elision_matches_only_a_product_name():
    page = norm("Personnes : 2 doses du vaccin (Shingrix®) aux temps 0 et 2 mois. Abrysvo soll allen")
    assert quotes.elided("2 doses du vaccin […] aux temps 0 et 2 mois.", page) == ["Shingrix"]
    assert quotes.elided("[…] soll allen", page) == ["Abrysvo"]
    assert quotes.elided("Personnes : […] aux temps 0", page) is None  # would stitch unrelated text
    assert quotes.elided("2 doses du vaccin aux temps 0", page) is None  # a plain quote must be contiguous


@needs_text
def test_every_elision_in_the_registry_hides_a_product_name():
    used = {k: c for k, c in REGISTRY.items() if S.ELISION in c.quote or S.ELISION in (c.quote_fr or "")}
    assert used
    for k, c in used.items():
        for doc, page, quote in [(c.doc_id, c.page, c.quote)] + ([c.local("fr")] if c.local("fr") else []):
            if S.ELISION in quote:
                cut = quotes.elided(quote, quotes.pages(doc)[page - 1])
                assert cut and set(cut) <= set(S.ELIDED_NAMES), (k, doc, cut)


# ---- rank 19: version of the pack, start-up check, held verdicts --------------------------------------------------------
VERSION = re.compile(r"^datapack-(\d{4}-\d{2}-\d{2}|unknown)\+[0-9a-f]{8} / engine \S+$")


@needs_pack
def test_rules_version_names_the_pack_freeze_date_and_hash(pack_table):
    v = quotes.rules_version()
    assert VERSION.match(v) and v.startswith("datapack-2026-12-02+"), v
    d = _decide(*CASES[1], "de", pack_table)
    m = engine.meta(pack_table)
    assert d["rules_version"] == m["rules_version"] == v
    assert m["source_check"]["status"] in ("ok", "partial") and m["source_check"]["changed"] == []


def test_rules_version_without_a_pack(monkeypatch):
    monkeypatch.delenv("DATAPACK_DIR", raising=False)
    assert quotes.rules_version().startswith("datapack-none / engine ")
    assert quotes.source_check().status == "unchecked"


def test_startup_report_states_the_check():
    r = server.startup_source_report()
    assert r.startswith("rules datapack-") and "passages checked" in r


def _temp_pack(tmp_path, drop=(), replace=None):
    """A copy of the pack as symlinks, without the files in drop and with replace = {name: bytes}."""
    src = quotes.datapack_dir()
    for rel in quotes.pack_files(src):
        if rel in drop:
            continue
        dst = tmp_path / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        if replace and rel in replace:
            dst.write_bytes(replace[rel])
        else:
            os.symlink(os.path.join(src, rel), dst)
    return str(tmp_path)


def _held(d):
    return {(v["vaccine"], part): x for v in d["vaccines"]
            for part, x in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                            ("today", v["coverage"]["today"]), ("from_2027", v["coverage"]["from_2027_01_01"]))
            if x["rule_id"] == "source.changed"}


@needs_pack
def test_a_missing_source_document_holds_the_verdicts_that_cite_it(tmp_path, monkeypatch, pack_table):
    before = quotes.rules_version()
    monkeypatch.setenv("DATAPACK_DIR", _temp_pack(tmp_path, drop={"01_Official_documents/" + S.SOURCES["D05"]["file"]}))
    sc = quotes.source_check()
    assert sc.status == "changed" and {c[1] for c in sc.changed} == {"D05"}
    assert quotes.rules_version() != before
    for lang, word in (("de", "Quelle geändert"), ("fr", "Source modifiée"), ("en", "Source changed")):
        d = _decide({"canton": "BE", "age_years": 78, "immunodeficiency": "none", "conditions": [],
                     "nursing_home_resident": False, "vaccination_record_available": True}, ["rsv", "influenza"],
                    lang, pack_table)
        held = _held(d)
        assert ("rsv", "recommended") in held and all(v != "influenza" for v, _ in held)
        rsv = d["vaccines"][0]
        assert rsv["status"] == "info_missing" and rsv["next_due"] is None
        assert held[("rsv", "recommended")]["value"] == "needs_info"
        assert word in held[("rsv", "recommended")]["reason"]
        assert "information" in d["headline"] or "Angabe" in d["headline"]
    m = engine.meta(pack_table)
    assert m["source_check"]["status"] == "changed" and m["rules_version"] == quotes.rules_version()


@needs_pack
def test_a_changed_table_cell_holds_the_pharmacy_verdict(tmp_path, monkeypatch, pack_table):
    src = os.path.join(quotes.datapack_dir(), "02_Cantonal_table.xlsx")
    out = tmp_path / "edited.xlsx"
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        edits = 0
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename.startswith("xl/") and b"and/or polio; mpox.<" in data:  # cell B5 of National_2027
                data, edits = data.replace(b"and/or polio; mpox.<", b"and/or polio; mpox; measles.<"), edits + 1
            zout.writestr(item, data)
        assert edits == 1
    monkeypatch.setenv("DATAPACK_DIR", _temp_pack(tmp_path / "pack", replace={"02_Cantonal_table.xlsx": out.read_bytes()}))
    sc = quotes.source_check()
    assert [c[0] for c in sc.changed] == ["T01_DOCTOR_CASES"]
    d = _decide({"canton": "ZH", "age_years": 70, "immunodeficiency": "moderate"}, ["influenza"], "de", pack_table)
    held = _held(d)
    assert ("influenza", "pharmacy") in held and "Kantonale Tabelle" in held[("influenza", "pharmacy")]["reason"]
    assert ("influenza", "recommended") not in held


@needs_text
def test_a_swapped_plan_pdf_holds_every_plan_verdict(tmp_path, monkeypatch, pack_table):
    """The audit's case: the German plan replaced by another document under the same name."""
    other = open(os.path.join(quotes.datapack_dir(), "01_Official_documents", S.SOURCES["D02"]["file"]), "rb").read()
    monkeypatch.setenv("DATAPACK_DIR", _temp_pack(
        tmp_path, replace={"01_Official_documents/" + S.SOURCES["D01"]["file"]: other}))
    sc = quotes.source_check()
    assert sc.status == "changed" and {c[1] for c in sc.changed} == {"D01"}
    d = _decide(*CASES[1], "fr", pack_table)
    held = _held(d)
    assert ("herpes_zoster", "recommended") in held and ("influenza", "recommended") in held
    assert "Schweizerischer Impfplan 2026, p." in held[("influenza", "recommended")]["reason"]
    assert d["coadministration"]["value"] == "needs_info"
    assert all(v["status"] == "info_missing" for v in d["vaccines"])


@needs_pack
def test_a_pack_without_the_french_plan_keeps_the_french_passages(tmp_path, monkeypatch, pack_table):
    """The French plan is an addition to the pack: without it the answer is unchanged and the passage stays."""
    monkeypatch.setenv("DATAPACK_DIR", _temp_pack(tmp_path, drop={"01_Official_documents/" + S.SOURCES["D01_FR"]["file"]}))
    sc = quotes.source_check()
    assert sc.status != "changed" and not sc.failed and not sc.failed_local
    de, fr = (_decide(*CASES[1], lg, pack_table) for lg in ("de", "fr"))
    assert not _held(de) and not _held(fr)
    assert all("quote_local" in c for c in _citations(fr) if c["doc_id"] == "D01")
    strip = lambda d: [{k: v for k, v in c.items() if not k.endswith("_local")} for c in _citations(d)]
    assert strip(de) == strip(fr)


@needs_text
def test_an_unreadable_source_file_holds_its_verdicts_and_the_engine_keeps_answering(tmp_path, monkeypatch, pack_table):
    monkeypatch.setenv("DATAPACK_DIR", _temp_pack(
        tmp_path, replace={"01_Official_documents/" + S.SOURCES["D05"]["file"]: b"not a pdf"}))
    sc = quotes.source_check()
    assert {c[1] for c in sc.changed} == {"D05"} and "cannot be read" in sc.changed[0][4]
    d = _decide({"canton": "BE", "age_years": 78, "immunodeficiency": "none", "conditions": [],
                 "nursing_home_resident": False, "vaccination_record_available": True}, ["rsv"], "de", pack_table)
    assert ("rsv", "recommended") in _held(d)
    status, body = server.handle("GET", "/api/meta", None)
    assert status == 200 and body["source_check"]["status"] == "changed"


@needs_pack
def test_a_stray_file_in_the_pack_does_not_change_the_version(tmp_path, monkeypatch):
    before = quotes.rules_version()
    d = _temp_pack(tmp_path)
    (tmp_path / "01_Official_documents" / ".DS_Store").write_bytes(b"x")
    monkeypatch.setenv("DATAPACK_DIR", d)
    assert quotes.rules_version() == before


@needs_pack
@pytest.mark.parametrize("lang", ["de", "fr"])
def test_every_canton_and_vaccine_answer_has_passages_and_no_product_name(pack_table, lang):
    for canton in [c["code"] for c in engine.meta(pack_table)["cantons"]]:
        for patient in ({"canton": canton, "age_years": 70, "immunodeficiency": "moderate"},
                        {"canton": canton, "age_years": 30, "pregnant": True, "pregnancy_week": 34,
                         "due_date": "2027-01-10", "immunodeficiency": "none", "conditions": []}):
            d = _decide(patient, None, lang, pack_table)
            cites = list(_citations(d))
            assert not [c["section"] for c in cites if not c["quote"].strip()], canton
            assert not [t for t in _texts(d) if BRAND.search(t)], canton
            if lang == "fr":
                assert all("quote_local" in c for c in cites if c["doc_id"] == "D01"), canton


# ---- repair round: the data date the results header and patient sheet read; one location per changed source ---------
@needs_pack
@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_answer_and_meta_carry_the_pack_freeze_date(pack_table, lang):
    """The frontend reads the data date from dataset_date (schemas.ts); rules_version now carries a hash after the date,
    which the old header regex did not accept, so the date also arrives as its own field."""
    d = _decide(*CASES[1], lang, pack_table)
    assert d["dataset_date"] == "2026-12-02"
    assert engine.meta(pack_table)["dataset_date"] == "2026-12-02"
    assert d["rules_version"].startswith("datapack-" + d["dataset_date"] + "+")


def test_dataset_date_is_null_without_a_pack(monkeypatch, synth_table):
    monkeypatch.delenv("DATAPACK_DIR", raising=False)
    d = _decide(*CASES[1], "de", synth_table)
    assert d["dataset_date"] is None and engine.meta(synth_table)["dataset_date"] is None


def test_held_reason_names_each_changed_location_once():
    """Two citations of the same page (or three of one unreadable file) name that location once in the reason."""
    c = {"doc_id": "D05", "title": "RSV-Bulletin", "page": 4, "quote": "x"}
    assert quotes._where_all([c, dict(c, quote="y"), dict(c, quote="z")], "de") == "RSV-Bulletin, S. 4"
    other = dict(c, page=5)
    assert quotes._where_all([c, other, c], "fr") == "RSV-Bulletin, p. 4, 5"
    table = {"doc_id": "T01", "title": "Kantonale Tabelle", "page": None, "quote": "x"}
    assert quotes._where_all([other, table, c], "de") == "RSV-Bulletin, S. 5, 4; Kantonale Tabelle"
    nopage = dict(c, page=None)
    assert quotes._where_all([nopage, nopage, nopage], "en") == "RSV-Bulletin"


@needs_text
def test_a_dropped_plan_page_names_each_page_once(tmp_path, monkeypatch, pack_table):
    """The verifier's case: page 15 of the German plan emptied. Every held reason names each location only once."""
    pypdf = pytest.importorskip("pypdf")
    src = os.path.join(quotes.datapack_dir(), "01_Official_documents", S.SOURCES["D01"]["file"])
    r, w = pypdf.PdfReader(src), pypdf.PdfWriter()
    for i, page in enumerate(r.pages):
        if i == 14:
            w.add_blank_page(width=float(page.mediabox.width), height=float(page.mediabox.height))
        else:
            w.add_page(page)
    out = tmp_path / "plan.pdf"
    with open(out, "wb") as f:
        w.write(f)
    monkeypatch.setenv("DATAPACK_DIR", _temp_pack(
        tmp_path / "pack", replace={"01_Official_documents/" + S.SOURCES["D01"]["file"]: out.read_bytes()}))
    assert quotes.source_check().status == "changed"
    reasons = [x["reason"] for lg in ("de", "fr") for x in _held(_decide(*CASES[1], lg, pack_table)).values()]
    assert reasons
    for reason in reasons:
        locs = re.findall(r"Schweizerischer Impfplan 2026, (?:S\.|p\.) \d+", reason)
        assert locs and len(locs) == len(set(locs)), reason


def test_operations_runbook_states_the_computed_version():
    """docs/OPERATIONS.md has no open TODO or stale branch name, and every rules_version it shows has the form the
    engine computes (no instruction to bump the pack version by hand)."""
    from pathlib import Path
    doc = Path(__file__).resolve().parents[2] / "docs" / "OPERATIONS.md"
    if not doc.exists():
        pytest.skip("no docs/OPERATIONS.md on this branch")
    text = doc.read_text(encoding="utf-8")
    assert not re.search(r"TODO|task/2-engine", text)
    assert not re.search(r"[Bb]ump the engine/data-pack version", text)
    examples = re.findall(r"`(datapack-\d[^`]*)`", text)
    assert examples and all(VERSION.match(e) for e in examples if " / engine " in e), examples
    assert "—" not in text
