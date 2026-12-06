"""Drives the WhatsApp Web call in the agent's own Chrome window (started by `./call.sh chrome` with a local DevTools
port): the agent picks up a ringing call, and a hang-up on the page or the end of the agent's call ends the call itself.

    python wa_chrome.py hangup   click the end-call button in every WhatsApp Web page; exit 0 if one was clicked
    python wa_chrome.py answer   click the accept button of a ringing call, then wait until the call is on; exit 0 if so
    python wa_chrome.py state    print ringing, call or idle (what WhatsApp Web shows now); exit 0
    python wa_chrome.py buttons  list the buttons WhatsApp Web shows now (to adjust the labels below after a UI change)

Only talks to 127.0.0.1. Nothing is recorded or stored."""
import json
import sys
import urllib.request

import websocket

PORT = 9229
# the end-call button's accessible name in the languages WhatsApp Web may run in (matched case-insensitively)
END_CALL = r"end call|end the call|hang up|leave call|anruf beenden|auflegen|raccrocher|terminer l.appel|fin de l.appel"

# the accept and decline buttons of a ringing call; a ringing call shows both (an "Accept" alone may be another dialog)
ACCEPT = r"^(accept|accept call|answer|answer call|annehmen|anruf annehmen|accepter|accepter l.appel|r[ée]pondre)$"
DECLINE = r"^(decline|decline call|ignore|reject|ablehnen|anruf ablehnen|ignorieren|refuser|rejeter|ignorer)$"
ACCEPT_ICON = '[data-icon*="call-accept"], [data-icon*="accept-call"], [data-icon*="call-answer"], [data-icon*="answer-call"]'
DECLINE_ICON = '[data-icon*="call-decline"], [data-icon*="decline-call"], [data-icon*="call-reject"]'

STATE = r"""
(() => {
  const name = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '').trim();
  const buttons = [...document.querySelectorAll('button, [role=button]')];
  const by = (re, icons) => buttons.find(b => new RegExp(re, 'i').test(name(b))) ||
    [...document.querySelectorAll(icons)].map(i => i.closest('button, [role=button]')).find(Boolean);
  const accept = by(%s, %s), decline = by(%s, %s);
  if (accept && decline) {
    if (%s) { accept.click(); return JSON.stringify('accepted:' + (name(accept) || 'icon')); }
    return JSON.stringify('ringing');
  }
  const end = by(%s, '[data-icon*="call-end"], [data-icon*="end-call"], [data-icon*="hangup"]');
  return JSON.stringify(end ? 'call' : 'idle');
})()
"""

FIND = r"""
(() => {
  const want = new RegExp(%s, 'i');
  const name = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '').trim();
  const buttons = [...document.querySelectorAll('button, [role=button]')];
  if (%s) return JSON.stringify(buttons.map(b => name(b)).filter(Boolean).slice(0, 80));
  let hit = buttons.find(b => want.test(name(b)));
  if (!hit) {  // an icon-only button: WhatsApp marks its icons with data-icon
    const icon = document.querySelector('[data-icon*="call-end"], [data-icon*="end-call"], [data-icon*="hangup"]');
    hit = icon && icon.closest('button, [role=button]');
  }
  if (!hit) return JSON.stringify(null);
  hit.click();
  return JSON.stringify(name(hit) || 'icon');
})()
"""


def pages():
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=2) as r:
        # WhatsApp's call window may be a popup without a whatsapp URL (about:blank, blob:): those count too
        return [t for t in json.load(r) if t.get("type") == "page" and
                ("whatsapp" in t.get("url", "") or t.get("url", "").startswith(("about:blank", "blob:")))]


def evaluate(target, expression):
    ws = websocket.create_connection(target["webSocketDebuggerUrl"], timeout=3, suppress_origin=True)
    try:
        ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate",
                            "params": {"expression": expression, "returnByValue": True, "userGesture": True}}))
        while True:
            msg = json.loads(ws.recv())
            if msg.get("id") == 1:
                return json.loads(msg.get("result", {}).get("result", {}).get("value") or "null")
    finally:
        ws.close()


def state(click: bool = False) -> str:
    """ringing, call or idle over every WhatsApp page (ringing wins); with click, a ringing call is accepted and the
    answer is accepted:<button>. No agent Chrome: idle."""
    try:
        targets = pages()
    except OSError:
        return "idle"
    expr = STATE % (json.dumps(ACCEPT), json.dumps(ACCEPT_ICON), json.dumps(DECLINE), json.dumps(DECLINE_ICON),
                    "true" if click else "false", json.dumps(END_CALL))
    seen = []
    for t in targets:
        try:
            seen.append(evaluate(t, expr) or "idle")
        except Exception:  # a page that closed meanwhile
            pass
    for want in ("accepted:", "ringing", "call"):
        hit = [s for s in seen if s.startswith(want)]
        if hit:
            return hit[0]
    return "idle"


def answer(timeout: float = 6.0) -> bool:
    """Accept the ringing call and wait until WhatsApp shows the call (its end-call button)."""
    import time
    got = state(click=True)
    if not got.startswith("accepted:"):
        print(f"wa_chrome: no ringing call to answer ({got})")
        return got == "call"
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if state() == "call":
            print(f"wa_chrome: answered the call ({got[9:]})")
            return True
        time.sleep(0.2)
    print(f"wa_chrome: pressed {got[9:]}, but no call came up within {timeout:.0f} s")
    return False


def run(list_only: bool, quiet: bool = False):
    try:
        targets = pages()
    except OSError as e:
        if not quiet:
            print(f"wa_chrome: no agent Chrome on port {PORT} ({e}); start it with ./call.sh chrome (Mac) or Chrome with --remote-debugging-port=9229")
        return None
    results = []
    for t in targets:
        try:
            results.append(evaluate(t, FIND % (json.dumps(END_CALL), "true" if list_only else "false")))
        except Exception as e:  # a page that closed meanwhile
            if not quiet:
                print(f"wa_chrome: {t.get('url', '')[:60]}: {e}")
    return results


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "hangup"
    if mode == "state":
        print(state())
        sys.exit(0)
    if mode == "answer":
        sys.exit(0 if answer() else 1)
    out = run(mode == "buttons")
    if mode == "buttons":
        print(json.dumps(out, ensure_ascii=False, indent=1))
        sys.exit(0 if out is not None else 1)
    clicked = [r for r in (out or []) if r]
    if out is not None and not clicked:  # keep what WhatsApp Web showed, to fix END_CALL after a UI change
        import pathlib
        seen = run(True, quiet=True) or []
        (pathlib.Path(__file__).parent / "wa_buttons.log").write_text(json.dumps(seen, ensure_ascii=False, indent=1))
    print(f"wa_chrome: ended the call ({clicked[0]})" if clicked else "wa_chrome: no call to end")
    sys.exit(0 if clicked else 1)
