"""Missed ringing: the toast's decline button is named in a form DECLINE does not list although ACCEPT lists the
matching accept form ("Accepter l'appel" is listed, "Refuser l'appel" is not; "Accept call"/"Reject call"). The
call reads as idle: the watcher never picks it up and answer() reports there is nothing to answer."""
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

TOAST = ('<div role="dialog"><span>{title}</span><button id="acc" aria-label="{a}"></button>'
         '<button id="dec" aria-label="{d}"></button></div>')
INCALL = '<div role="dialog"><button id="end" aria-label="End call"></button></div>'
LABELS = {
    "fr": ("Appel vocal entrant", "Accepter l’appel", "Refuser l’appel"),
    "fr ascii": ("Appel vocal entrant", "Accepter l'appel", "Refuser l'appel"),
    "en reject": ("Incoming voice call", "Accept call", "Reject call"),
    "en ignore": ("Incoming voice call", "Answer call", "Ignore call"),
}


@pytest.mark.parametrize("lang", list(LABELS))
def test_ringing_toast_reads_as_ringing(monkeypatch, lang):
    title, a, d = LABELS[lang]
    page = Page(TOAST.format(title=title, a=a, d=d), after_click={"acc": INCALL})
    use_pages(monkeypatch, [page])
    assert wa_chrome.state() == "ringing", f"{lang}: {a!r}/{d!r} toast"
    assert wa_chrome.answer(timeout=0.3) and page.clicks == ["acc"]
