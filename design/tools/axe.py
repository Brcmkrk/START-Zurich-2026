"""Run axe-core (WCAG 2.2 A and AA rules) on every state of the counter screen and fail on serious or critical issues.
States: empty, open question, answer preview, changed, evidence, French, the evidence sheet at 800 px, phone at 390 px.
Needs axe.min.js next to this file in vendor/ (MPL-2.0; not committed):
  cd design/tools/vendor && npm pack axe-core@4.14.1 && tar -xzf axe-core-4.14.1.tgz package/axe.min.js && mv package/axe.min.js .
Run: <python with playwright> axe.py [base-url]   (default http://localhost:5179/)"""
import asyncio, pathlib, sys
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5179/"
AXE = pathlib.Path(__file__).with_name("vendor") / "axe.min.js"
Q = "Guten Tag, ich bin 55 Jahre alt und wohne in Zürich. Kann ich die Impfung gegen Grippe und gegen Gürtelrose bei Ihnen machen?"
RUN = """async () => {
  const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } });
  return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length,
    where: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
}"""

async def scan(pg, name, bad):
    await pg.add_script_tag(path=str(AXE))
    for v in await pg.evaluate(RUN):
        serious = v["impact"] in ("serious", "critical")
        print(f"{'FAIL' if serious else 'note'} {name}: {v['id']} ({v['impact']}, {v['n']}x) {v['help']} @ {v['where']}")
        if serious: bad.append((name, v["id"]))

async def main():
    if not AXE.exists(): sys.exit(f"missing {AXE}; see the docstring")
    bad = []
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome")
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        await pg.goto(BASE); await pg.wait_for_selector("#intro li"); await scan(pg, "empty", bad)
        await pg.goto(BASE + "?q=" + Q); await pg.wait_for_selector("td[data-key]")
        await pg.wait_for_function("document.querySelector('.q-opt .o-n') && !document.querySelector('.q-opt .o-n').textContent.includes('…')")
        await scan(pg, "open question", bad)
        await pg.hover(".q-opt >> nth=0"); await pg.wait_for_timeout(400); await scan(pg, "answer preview", bad)  # after the 180 ms colour transition
        await pg.click(".q-opt >> nth=1"); await pg.wait_for_selector("td.changed"); await pg.wait_for_timeout(2200)
        await scan(pg, "changed", bad)
        await pg.click("td[data-key] .verdict >> nth=2"); await pg.wait_for_timeout(300); await scan(pg, "evidence", bad)
        await pg.click("[data-lang=fr]"); await pg.wait_for_function("document.documentElement.lang === 'fr'"); await pg.wait_for_timeout(800)
        await scan(pg, "french", bad)
        await pg.set_viewport_size({"width": 800, "height": 900}); await pg.click("td[data-key] .verdict >> nth=1")
        await pg.wait_for_timeout(300); await scan(pg, "evidence sheet 800px", bad)
        await pg.keyboard.press("Escape")
        ph = await b.new_page(viewport={"width": 390, "height": 844})
        await ph.goto(BASE + "?q=" + Q); await ph.wait_for_selector("td[data-key]"); await ph.wait_for_timeout(1200)
        await scan(ph, "phone 390px", bad)
        await b.close()
    print(f"{len(bad)} serious or critical" + (": " + ", ".join(f"{a}/{b}" for a, b in bad) if bad else ""))
    sys.exit(1 if bad else 0)

asyncio.run(main())
