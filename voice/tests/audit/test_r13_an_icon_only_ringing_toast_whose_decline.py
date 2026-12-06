"""An icon-only ringing toast whose decline button shows the hang-up glyph (data-icon "call-end", the same glyph
the end-call selector looks for) and is not in DECLINE_ICON: STATE finds no decline, so no ringing, then finds the
decline button as an end-call button and reports "call". answer() then reports success without clicking anything,
and page_answer starts the agent while the phone still rings."""
# ---- in-process DOM: wa_chrome's page scripts run in node + jsdom (innerText = textContent) ----------------------
import json
import os
import shutil
import subprocess
import tempfile

import pytest

from voice import wa_chrome

_JSDOM = [d for d in (os.environ.get("JSDOM_NODE_PATH", ""), "/Users/jr/hifz/build/node_modules")
          if d and os.path.isdir(os.path.join(d, "jsdom"))]
if not shutil.which("node") or not _JSDOM:
    pytest.skip("needs node and jsdom (set JSDOM_NODE_PATH)", allow_module_level=True)

_RUNNER = r"""
const {JSDOM} = require('jsdom');
const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const w = new JSDOM(input.html, {runScripts: 'outside-only'}).window;
Object.defineProperty(w.HTMLElement.prototype, 'innerText', {get() { return this.textContent; }});
const clicks = [];
w.document.addEventListener('click', e => clicks.push(e.target.id), true);
let value, error = null;
try { value = w.eval(input.expr); } catch (e) { error = String(e); }
process.stdout.write(JSON.stringify({value, error, clicks}));
"""


def _run(html, expr):
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
        f.write(_RUNNER)
    try:
        out = subprocess.run(["node", f.name], input=json.dumps({"html": html, "expr": expr}), capture_output=True,
                             text=True, env={**os.environ, "NODE_PATH": _JSDOM[0]}, check=True, timeout=60)
    finally:
        os.unlink(f.name)
    got = json.loads(out.stdout)
    assert got["error"] is None, got["error"]  # a jsdom failure must not pass for "idle"
    return got


class Page:
    """A DevTools page target whose DOM is `html`; a click on an element id listed in `after_click` swaps the DOM."""

    def __init__(self, html, url="https://web.whatsapp.com/", after_click=None):
        self.html, self.url, self.after_click, self.clicks = html, url, after_click or {}, []


def use_pages(monkeypatch, pages):
    def fake_pages():
        return [{"type": "page", "url": p.url, "webSocketDebuggerUrl": "ws://127.0.0.1:9229/x", "_page": p}
                for p in pages]

    def fake_evaluate(target, expression):
        page = target["_page"]
        got = _run(page.html, expression)
        page.clicks += got["clicks"]
        for c in got["clicks"]:
            page.html = page.after_click.get(c, page.html)
        return json.loads(got["value"] or "null")  # as wa_chrome.evaluate

    monkeypatch.setattr(wa_chrome, "pages", fake_pages)
    monkeypatch.setattr(wa_chrome, "evaluate", fake_evaluate)


class _Monitor:
    def __init__(self):
        self.actions, self.events = {}, []

    def publish(self, event):
        self.events.append(event)
# ----------------------------------------------------------------------------------------------------------------

INCALL = '<div role="dialog"><button id="end" aria-label="End call"></button></div>'
ICON_TOAST = ('<div role="dialog"><span>Incoming voice call</span>'
              '<div role="button" id="acc"><span data-icon="call-accept"></span></div>'
              '<div role="button" id="dec"><span data-icon="call-end"></span></div></div>')


def test_icon_only_toast_reads_as_ringing(monkeypatch):
    use_pages(monkeypatch, [Page(ICON_TOAST)])
    assert wa_chrome.state() != "call", "a ringing toast reads as an ongoing call"


def test_answer_does_not_report_success_without_a_click(monkeypatch):
    page = Page(ICON_TOAST, after_click={"acc": INCALL})
    use_pages(monkeypatch, [page])
    ok = wa_chrome.answer(timeout=0.3)
    assert (ok, page.clicks) != (True, []), "answer() reported the call as answered; nothing was clicked"
