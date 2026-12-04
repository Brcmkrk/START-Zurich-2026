"""Drive the VaxGuide counter prototype as a pharmacist would and assert what the design contract promises.
Needs the engine on :8000 and the page under test. Run: <python with playwright> check.py [base-url]"""
import asyncio, json, re, sys, urllib.request
from playwright.async_api import async_playwright
from common import BASE, Q, Q8, Q_NO_AGE, launch, ready
BAND = """() => {
          const vh = innerHeight, bad = [], ctl = [...document.querySelectorAll('main button, main a[href], main summary, header button')];
          let n = 0;
          for (const e of ctl) {
            const r = e.getBoundingClientRect();
            if (!r.width || !r.height || r.top < 30 || r.bottom > vh - 30) continue; // only controls whose whole band is on screen
            const x = r.left + Math.min(r.width / 2, 12), cy = r.top + r.height / 2;
            const self = document.elementFromPoint(x, cy);
            if (!self || !(self === e || e.contains(self))) continue; // scrolled out of its frame or covered: not on screen
            n++;
            const own = [cy - 21, cy + 21].every((y) => { const h = document.elementFromPoint(x, y); return h && (h === e || e.contains(h)); });
            if (!own) bad.push(e.textContent.trim().slice(0, 24) || e.className);
          }
          return { n, bad }; }"""
LAYERS = (("recommended", lambda v: v["recommended"]), ("pharmacy", lambda v: v["pharmacy"]),
          ("coverage.today", lambda v: v["coverage"]["today"]), ("coverage.from_2027_01_01", lambda v: v["coverage"]["from_2027_01_01"]))
results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS" if ok else "FAIL"), name, detail)
def engine(body):
    r = urllib.request.Request("http://127.0.0.1:8000/api/decide", json.dumps(body).encode(), {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(r))
def sigof(d): return {f"{v['vaccine']}.{k}": g(v)["value"] for v in d["vaccines"] for k, g in LAYERS}
async def main():
    async with async_playwright() as p:
        b = await launch(p)
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        pg.on("console", lambda m: m.type in ("error", "warning") and errors.append(m.text))
        pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(BASE + "?q=" + Q)
        await ready(pg)
        base = {"language": "de", "vaccines": ["influenza", "herpes_zoster"], "patient": {"canton": "ZH", "age_years": 55}}
        want = sigof(engine(base))
        states = await pg.eval_on_selector_all("td[data-key]", "els => Object.fromEntries(els.map(e => [e.dataset.key, e.className.match(/s-(\\w+)/)[1]]))")
        check("8 verdict cells for 2 vaccines", len(states) == 8, str(len(states)))
        # the team spec (#9): its font and colours are the ones in use, and every control takes a click in a 44 px band
        spec = await pg.evaluate("""() => { const b = getComputedStyle(document.body);
          return { font: b.fontFamily.split(',')[0].replace(/"/g, ''), loaded: document.fonts.check('16px "Source Sans 3"'),
                   ink: b.color, page: b.backgroundColor }; }""")
        check("spec font and colours in use", spec == {"font": "Source Sans 3", "loaded": True, "ink": "rgb(32, 38, 44)", "page": "rgb(245, 246, 247)"}, str(spec))
        short = await pg.evaluate(BAND)
        check("every control on screen takes a click in a 44 px band", not short["bad"], f"{short['n']} controls; short: {short['bad'][:6]}")
        check("every needs_info cell is drawn as ask", all((states[k] == "ask") == (v == "needs_info") for k, v in want.items()))
        alt = sigof(engine({**base, "patient": {**base["patient"], "immunodeficiency": "none"}}))
        n_none = sum(want[k] != alt[k] for k in want)
        counts = await pg.eval_on_selector_all(".q-opt .o-n", "els => els.map(e => e.textContent)")
        check("count on 'Nein' equals the engine diff", int(re.findall(r"\d+", counts[0])[-1]) == n_none, f"{counts[0]!r} vs {n_none}")
        # keyboard reaches the options and focus previews exactly the cells that change
        if await pg.is_visible("#ask-input"): await pg.focus("#ask-input")
        for _ in range(80):
            await pg.keyboard.press("Tab")
            if await pg.evaluate("document.activeElement.classList.contains('q-opt')"): break
        check("Tab reaches the question options", await pg.evaluate("document.activeElement.classList.contains('q-opt')"))
        pv = await pg.eval_on_selector_all("td.previewing", "els => els.length")
        check("keyboard focus previews the changed cells", pv == n_none, f"{pv} vs {n_none}")
        await pg.keyboard.press("Enter")
        await pg.wait_for_selector("td.changed")
        ch = await pg.eval_on_selector_all("td.changed", "els => els.length")
        check("changed cells after answering equal the preview count", ch == n_none, f"{ch} vs {n_none}")
        befores = await pg.eval_on_selector_all("td.changed .was", "els => els.length")
        check("every changed cell shows its old value", befores == ch, f"{befores} of {ch}")
        panel = await pg.text_content("#panel")
        check("receipt states the count", f"{n_none} Urteile geändert" in panel, panel[:80])
        # the bracket is drawn on the frame after the verdicts settle, so give it that frame
        try: ticks = await (await pg.wait_for_function("document.querySelectorAll('#bracket .b-tick').length", timeout=2000)).json_value()
        except Exception: ticks = 0
        check("bracket drawn for the changed rows", ticks > 0, f"{ticks} ticks")
        # a cited passage carries a mark for the fact that changed
        if await pg.is_visible("#panel .show-changes"): await pg.click("#panel .show-changes")
        marks = await pg.eval_on_selector_all("#panel blockquote mark", "els => els.map(e => e.textContent)")
        check("receipt quote marks the decisive words", len(marks) > 0, ", ".join(marks[:4]))
        # language switch keeps every verdict state
        before = await pg.eval_on_selector_all("td[data-key]", "els => els.map(e => e.dataset.key + e.className.match(/s-\\w+/)[0])")
        await pg.click("[data-lang=fr]")
        await pg.wait_for_function("document.documentElement.lang === 'fr' && document.querySelector('tbody tr:nth-child(3) th').textContent.includes('AOS')")
        after = await pg.eval_on_selector_all("td[data-key]", "els => els.map(e => e.dataset.key + e.className.match(/s-\\w+/)[0])")
        check("FR switch keeps every verdict state", before == after)
        await pg.click("[data-lang=de]")
        await pg.wait_for_timeout(500)
        # change a fact where it is named: the canton in the case line
        await pg.click("#case-h [data-edit=canton]")
        await pg.select_option("#editor select", "GE")
        await pg.wait_for_function("document.querySelector('#case-h').textContent.includes('Genf') || document.querySelector('#case-h').textContent.includes('Genève')")
        check("a fact from the case line re-decides", "GE" in await pg.text_content("tbody tr:nth-child(2) th"))
        # age validation
        await pg.click("#case-h [data-edit=age]")
        await pg.fill("#editor input[type=number]", "-3")
        await pg.press("#editor input[type=number]", "Tab")
        await pg.wait_for_timeout(500)
        msg = await pg.evaluate("document.querySelector('#editor input[type=number]').validationMessage")
        check("negative age refused in the UI", bool(msg) and "-3" not in await pg.text_content("#case-h"), msg)
        # adding a vaccine reports its verdicts as new, not "no verdict changed"
        await pg.click(".matrix .corner .quiet")
        await pg.click("#editor .chip >> text=/Pneumo/")
        await pg.wait_for_function("document.querySelectorAll('thead th.vx-head').length === 3")
        await pg.wait_for_timeout(400)
        ptxt = await pg.text_content("#panel")
        check("an added vaccine is reported as new verdicts", "neue Urteile" in ptxt, ptxt[:90])
        # the person's question leaves the address bar once read
        check("the question is not kept in the URL", "q=" not in await pg.evaluate("location.search"), await pg.evaluate("location.search"))
        # an evidence span never cuts a word in two
        cut = await pg.evaluate("""() => [...document.querySelectorAll('#read mark')].filter((m) => {
          const b = m.previousSibling?.textContent?.slice(-1) || '', a = m.nextSibling?.textContent?.[0] || '';
          return /\\p{L}/u.test(b) || /\\p{L}/u.test(a); }).map((m) => m.textContent)""")
        check("no underlined span cuts a word", not cut, ", ".join(cut))
        # no table yet (age missing): the question panel keeps a readable width
        pa = await b.new_page(viewport={"width": 1440, "height": 900})
        await pa.goto(BASE + "?q=" + Q_NO_AGE)
        await pa.wait_for_selector("#panel h2")
        w = await pa.evaluate("document.querySelector('#panel').getBoundingClientRect().width")
        check("without a table the question panel is readable", w >= 300, f"{w:.0f}px")
        # 8 vaccines: the matrix scrolls inside its frame, the page does not
        p8 = await b.new_page(viewport={"width": 1440, "height": 900})
        await p8.goto(BASE + "?q=" + Q8)
        await p8.wait_for_selector("td[data-key]")
        cols = await p8.eval_on_selector_all("thead th.vx-head", "els => els.length")
        sx = await p8.evaluate("window.scrollTo(500,0), window.scrollX")
        check("all 8 vaccines as columns, page does not scroll sideways", cols == 8 and sx == 0, f"cols={cols} scrollX={sx}")
        s8 = await p8.evaluate(BAND)
        check("8 vaccines: every control on screen takes a click in a 44 px band", not s8["bad"], f"{s8['n']} controls; short: {s8['bad'][:6]}")
        # narrow: evidence opens as a sheet; 390 px has no sideways scroll
        await pg.set_viewport_size({"width": 800, "height": 900})
        await pg.click("td[data-key] .verdict >> nth=1")
        check("narrow: a verdict opens the evidence sheet", await pg.evaluate("document.querySelector('#sheet').open"))
        await pg.keyboard.press("Escape")
        await pg.set_viewport_size({"width": 390, "height": 844})
        check("390 px: page does not scroll sideways", await pg.evaluate("window.scrollTo(400,0), window.scrollX") == 0)
        # a language switch while an answer is still loading keeps that answer's changes and receipt
        async def watched():
            x = await b.new_page(viewport={"width": 1440, "height": 900})
            x.on("console", lambda m: m.type in ("error", "warning") and errors.append(m.text))
            x.on("pageerror", lambda e: errors.append(str(e)))
            return x
        rc = await watched()
        await rc.goto(BASE + "?q=" + Q); await ready(rc)
        async def slow(route): await asyncio.sleep(1.2); await route.continue_()
        await rc.route("**/api/decide", slow)
        await rc.click(".q-opt >> nth=1"); await rc.wait_for_timeout(200)
        await rc.click("[data-lang=fr]"); await rc.wait_for_timeout(3500)
        n_rc = await rc.eval_on_selector_all("td.changed", "els => els.length")
        check("language switch during an answer keeps its changes", n_rc > 0 and "→" in await rc.text_content("#panel"), f"{n_rc} changed cells")
        await rc.close()
        # booklet entry not yet confirmed (what a booklet read gives): the engine asks history[i].confirmed; the answer must reach it as a fact
        bk = await watched()
        async def booklet(route):
            req = json.loads(route.request.post_data)
            o = json.load(urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:8000/api/ask", json.dumps(req).encode(), {"Content-Type": "application/json"})))
            pat = o["read"]["patient"]
            pat.update(immunodeficiency="none", history=[{"vaccine": "herpes_zoster", "date": "2025-06-01", "product": "Shingrix", "source": "booklet", "confirmed": False}])
            o["read"]["year_only"] = []
            o["decision"] = engine({"language": o["language"], "vaccines": o["read"]["vaccines"], "patient": pat})
            await route.fulfill(json=o)
        await bk.route("**/api/ask", booklet)
        await bk.goto(BASE + "?q=" + Q.replace("55 Jahre", "66 Jahre")); await ready(bk)
        bad = []
        bk.on("response", lambda r: r.status >= 400 and bad.append(r.url))
        q_bk = await bk.text_content(".q-text")
        await bk.click(".q-opt >> nth=0"); await bk.wait_for_timeout(2500)
        check("an unconfirmed booklet entry can be answered", "Shingrix" in q_bk and not bad and "→" in await bk.text_content("#panel"), f"{q_bk!r}; failed requests {len(bad)}")
        await bk.close()
        # the due date question takes a date, not a number
        dd = await watched()
        await dd.goto(BASE + "?q=" + "Grüezi, ich bin 30 Jahre alt, in der 30. Schwangerschaftswoche und wohne in Zürich. Kann ich mich gegen RSV impfen lassen?")
        await dd.wait_for_selector("td[data-key]"); await dd.wait_for_timeout(1500)
        for _ in range(4):
            if await dd.query_selector(".q-input input") or not await dd.query_selector(".q-opt"): break
            await dd.click(".q-opt >> nth=0"); await dd.wait_for_timeout(2500)
        typ = await dd.eval_on_selector(".q-input input", "e => e.type") if await dd.query_selector(".q-input input") else None
        if typ == "date":
            await dd.fill(".q-input input", "2027-02-15"); await dd.click(".q-input button"); await dd.wait_for_timeout(2500)
        check("the due date question takes a date and changes verdicts", typ == "date" and "15.02.2027" in await dd.text_content("#panel"), f"input type {typ}")
        await dd.close()
        e2 = await b.new_page()
        await e2.goto(BASE + "?api=http://127.0.0.1:8999")
        await e2.wait_for_timeout(800)
        check("engine down shows a named error with retry", "nicht erreichbar" in await e2.text_content("#intro") or "injoignable" in await e2.text_content("#intro") or "not reachable" in await e2.text_content("#intro"))
        real = [e for e in errors if "8999" not in e and "ERR_CONNECTION" not in e]
        check("no console errors or warnings", not real, "; ".join(real)[:300])
        await b.close()
    print(f"{sum(ok for _, ok in results)}/{len(results)} passed")
asyncio.run(main())
