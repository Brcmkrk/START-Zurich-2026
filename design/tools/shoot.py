"""Capture the counter prototype states for review: open question, hover preview, after the answer, French,
eight vaccines, phone width, no table yet. Run: <python with playwright> shoot.py [base-url] [out-dir]
Screens show quoted source text, so the output stays out of the repo (the data pack is team-internal)."""
import asyncio, pathlib, sys
from playwright.async_api import async_playwright
from common import BASE, Q as DE, Q8 as B8, Q_NO_AGE, launch, ready as _ready
OUT = sys.argv[2] if len(sys.argv) > 2 else str(pathlib.Path(__file__).resolve().parent.parent / "shots")  # gitignored
async def ready(pg):
    await _ready(pg, question=False)
    await pg.wait_for_timeout(500)
async def main():
    async with async_playwright() as p:
        b = await launch(p)
        pg = await b.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=2)
        await pg.goto(BASE + "?q=" + DE); await ready(pg); await pg.mouse.move(5, 995)
        await pg.screenshot(path=f"{OUT}/1_counter.png")
        await pg.hover(".q-opt >> nth=1"); await pg.wait_for_timeout(200)
        await pg.screenshot(path=f"{OUT}/2_preview.png")
        await pg.click(".q-opt >> nth=1"); await pg.wait_for_selector("td.changed"); await pg.mouse.move(5, 995); await pg.wait_for_timeout(2400)
        await pg.screenshot(path=f"{OUT}/3_changed.png")
        await pg.click("[data-lang=fr]"); await pg.wait_for_timeout(1200)
        await pg.screenshot(path=f"{OUT}/4_fr.png")
        p8 = await b.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=2)
        await p8.goto(BASE + "?q=" + B8); await ready(p8); await p8.mouse.move(5, 995)
        await p8.screenshot(path=f"{OUT}/5_eight.png")
        j = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        await j.goto(BASE + "?q=" + DE); await ready(j); await j.mouse.move(5, 895)
        await j.screenshot(path=f"{OUT}/1b_counter_1440.png")
        s0 = await b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        await s0.goto(BASE + "?q=" + Q_NO_AGE)
        await s0.wait_for_selector("#panel h2"); await s0.wait_for_timeout(600)
        await s0.screenshot(path=f"{OUT}/7_no_table.png")
        m = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        await m.goto(BASE + "?q=" + DE); await ready(m)
        await m.screenshot(path=f"{OUT}/6_phone.png", full_page=True)
        e = await b.new_page(viewport={"width": 1600, "height": 1000}, device_scale_factor=2)
        await e.goto(BASE); await e.wait_for_selector(".intro li")
        await e.screenshot(path=f"{OUT}/0_empty.png")
        await b.close()
asyncio.run(main())
