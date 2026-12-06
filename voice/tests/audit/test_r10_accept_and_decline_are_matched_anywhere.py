"""STATE pairs an "Accept" and a "Decline" button found anywhere in the document. A chat message with reply buttons
named Accept/Decline (WhatsApp Business quick replies) reads as a ringing call: the watcher clicks the chat's
"Accept" (a reply into the chat), and when a real call rings at the same time the click lands on the chat button,
not on the call."""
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

CHAT = ('<div id="main"><div class="message-in"><span>Your appointment is on Monday 10:00. Please confirm.</span>'
        '<div role="button" id="qr-accept">Accept</div><div role="button" id="qr-decline">Decline</div></div>'
        '<footer><div role="textbox" contenteditable="true"></div></footer></div>')
# the incoming-call toast rendered after the chat (a portal at the end of <body>), icon-only buttons
TOAST = ('<div role="dialog" id="toast"><span>Incoming voice call</span>'
         '<div role="button" id="call-acc"><span data-icon="call-accept"></span></div>'
         '<div role="button" id="call-dec"><span data-icon="call-decline"></span></div></div>')
INCALL = '<div role="dialog"><div role="button" id="end" aria-label="End call"></div></div>'


def test_chat_reply_buttons_are_not_a_ringing_call(monkeypatch):
    page = Page(CHAT)
    use_pages(monkeypatch, [page])
    assert wa_chrome.state() == "idle"


def test_watcher_does_not_reply_into_the_chat(monkeypatch):
    page = Page(CHAT)
    use_pages(monkeypatch, [page])
    desk = Desk(_Monitor(), parse=lambda line: ({}, []), log=lambda *a: None)
    desk.pick_up = lambda: wa_chrome.answer(timeout=0.3)
    desk.waiting = True
    times = iter([0.0, 2.0, 4.0, 6.0, 8.0, 10.0])
    desk.watch_app(wa_chrome.state, after=1.5, poll=0, rounds=6, clock=lambda: next(times))
    assert page.clicks == [], f"clicked {page.clicks} in the chat (each click sends a reply)"


def test_answer_clicks_the_call_not_the_chat(monkeypatch):
    page = Page(CHAT + TOAST, after_click={"call-acc": CHAT.replace("qr-", "x-") + INCALL})
    use_pages(monkeypatch, [page])
    ok = wa_chrome.answer(timeout=0.3)
    assert page.clicks == ["call-acc"], f"clicked {page.clicks}"
    assert ok
