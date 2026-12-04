"""Count what the first screen asks the eye to read, so "less overwhelming" is a number, not a feeling.
Opens the counter case at 1600x1000, then answers the open question, and for each state reports: words visible in
the viewport, underlined controls, tinted verdict cells, strings shown 3+ times, and whether the 2027 row fits.
Run: <python with playwright> calm.py [base-url]   (default http://localhost:5179/)"""
import asyncio, json, sys
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5179/"
Q = "Guten Tag, ich bin 55 Jahre alt und wohne in Zürich. Kann ich die Impfung gegen Grippe und gegen Gürtelrose bei Ihnen machen?"
MEASURE = r"""() => {
  const vh = innerHeight, vw = innerWidth;
  const inView = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
  const words = [], strings = new Map();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const s = n.textContent.replace(/\s+/g, " ").trim();
    if (!s) continue;
    const p = n.parentElement;
    if (!p || p.closest(".sr")) continue;
    const pr = p.getBoundingClientRect();
    if (pr.width <= 1 || pr.height <= 1) continue; // visually hidden text (kept for screen readers) is not read by the eye
    const cs = getComputedStyle(p);
    if (cs.visibility === "hidden" || cs.opacity === "0") continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    if (![...rg.getClientRects()].some(inView)) continue;
    words.push(...s.split(" "));
    if (s.length > 3) strings.set(s, (strings.get(s) || 0) + 1);
  }
  const ctl = [...document.querySelectorAll("a, button")].filter((e) => inView(e.getBoundingClientRect()));
  const underlined = ctl.filter((e) => getComputedStyle(e).textDecorationLine.includes("underline")).length;
  const white = new Set(["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)", "transparent"]);
  const tds = [...document.querySelectorAll("td[data-key]")];
  const tinted = tds.filter((td) => !white.has(getComputedStyle(td).backgroundColor)).length;
  const last = document.querySelector('tr[data-layer="coverage.from_2027_01_01"]');
  const r = last?.getBoundingClientRect();
  return { words: words.length, controls: ctl.length, underlined, cells: tds.length, tinted,
    repeated: [...strings].filter(([, k]) => k >= 3).map(([s, k]) => `${k}x ${s}`),
    row2027_fits: !!r && r.bottom <= vh, row2027_bottom: r ? Math.round(r.bottom) : null };
}"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome")
        pg = await b.new_page(viewport={"width": 1600, "height": 1000})
        await pg.goto(BASE + "?q=" + Q)
        await pg.wait_for_selector("td[data-key]")
        await pg.wait_for_timeout(1500)
        out = {"open": await pg.evaluate(MEASURE)}
        await pg.click(".q-opt >> nth=0")
        await pg.wait_for_selector("td.changed")
        await pg.wait_for_timeout(2500)
        out["answered"] = await pg.evaluate(MEASURE)
        await b.close()
    print(json.dumps(out, ensure_ascii=False, indent=1))

asyncio.run(main())
