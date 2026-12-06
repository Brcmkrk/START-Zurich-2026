"""answer() clicks Accept, WhatsApp Web shows the call, but its end button carries a label END_CALL does not list
(the German/French forms of the "leave call" END_CALL already lists, or the plain verb), so answer() reports failure
and Desk.watch_app never starts the agent on a call it has just accepted."""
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

from voice.standby import Desk

TOAST = ('<div id="chat"><span>Hallo</span></div>'
         '<div role="dialog"><button id="acc" aria-label="{a}"></button><button id="dec" aria-label="{d}"></button></div>')
INCALL = ('<div role="dialog"><button id="mute" aria-label="{m}"></button>'
          '<button id="end" aria-label="{e}"></button></div>')
CASES = {
    "de: Anruf verlassen": (("Annehmen", "Ablehnen"), ("Stummschalten", "Anruf verlassen")),
    "fr: Quitter l'appel": (("Accepter", "Refuser"), ("Couper le micro", "Quitter l’appel")),
    "de: Beenden": (("Annehmen", "Ablehnen"), ("Stummschalten", "Beenden")),
    "fr: Terminer": (("Accepter", "Refuser"), ("Couper le micro", "Terminer")),
}


def pages_for(case):
    (a, d), (m, e) = CASES[case]
    return Page(TOAST.format(a=a, d=d), after_click={"acc": INCALL.format(m=m, e=e)})


@pytest.mark.parametrize("case", list(CASES))
def test_answer_reports_the_call_it_accepted(monkeypatch, case):
    page = pages_for(case)
    use_pages(monkeypatch, [page])
    ok = wa_chrome.answer(timeout=0.5)
    assert page.clicks == ["acc"]  # the call was accepted in WhatsApp
    assert ok is True, f"{case}: answer() reported failure for a call it picked up"


@pytest.mark.parametrize("case", list(CASES))
def test_in_call_view_reads_as_call(monkeypatch, case):
    (m, e) = CASES[case][1]
    use_pages(monkeypatch, [Page(INCALL.format(m=m, e=e))])
    assert wa_chrome.state() == "call", f"{case}: the live call reads as {wa_chrome.state()!r}"


@pytest.mark.parametrize("case", ["de: Anruf verlassen"])
def test_auto_pick_up_starts_the_agent(monkeypatch, case):
    page = pages_for(case)
    use_pages(monkeypatch, [page])
    desk = Desk(_Monitor(), parse=lambda line: ({}, []), log=lambda *a: None)
    desk.pick_up = lambda: wa_chrome.answer(timeout=0.5)
    desk.waiting = True
    times = iter([0.0, 2.0, 4.0, 6.0])
    desk.watch_app(wa_chrome.state, after=1.5, poll=0, rounds=3, clock=lambda: next(times))
    assert page.clicks == ["acc"]
    assert desk.answer.is_set(), "WhatsApp accepted the call but the agent stays in standby (caller hears silence)"
