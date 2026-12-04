"""Run axe-core (WCAG 2.2 A and AA rules) on every state of the counter screen and fail on serious or critical issues.
States: empty, open question, answer preview, changed, evidence, French, the evidence sheet at 800 px, phone at 390 px.
On first run it fetches axe-core 4.14.1 (MPL-2.0) from the npm registry into vendor/ (not committed) and checks its
SHA-256, so a fresh clone needs no setup step.
Run: <python with playwright> axe.py [base-url]   (default http://localhost:5179/)"""
import asyncio, hashlib, io, pathlib, sys, tarfile, urllib.request
from playwright.async_api import async_playwright

AXE = pathlib.Path(__file__).with_name("vendor") / "axe.min.js"
AXE_URL = "https://registry.npmjs.org/axe-core/-/axe-core-4.14.1.tgz"
AXE_SHA256 = "29348999450cdf2849a8e70b7912fc2da85a849da39c0d0d5394f51d4a9ed95c"

def fetch_axe():
    """Download the pinned axe-core once; refuse a file whose hash differs from the pinned one."""
    tgz = urllib.request.urlopen(AXE_URL, timeout=60).read()
    with tarfile.open(fileobj=io.BytesIO(tgz)) as t:
        js = t.extractfile("package/axe.min.js").read()
    if hashlib.sha256(js).hexdigest() != AXE_SHA256: sys.exit(f"axe.min.js from {AXE_URL} does not match the pinned SHA-256")
    AXE.parent.mkdir(exist_ok=True); AXE.write_bytes(js)
from common import BASE, Q, launch, ready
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
    if not AXE.exists(): fetch_axe()
    bad = []
    async with async_playwright() as p:
        b = await launch(p)
        pg = await b.new_page(viewport={"width": 1440, "height": 900})
        await pg.goto(BASE); await pg.wait_for_selector("#intro li"); await scan(pg, "empty", bad)
        await pg.goto(BASE + "?q=" + Q); await ready(pg)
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
