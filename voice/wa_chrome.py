"""Drives the WhatsApp Web call in the agent's own Chrome window (started by `./call.sh chrome` with a local DevTools
port): the agent picks up a ringing call, and a hang-up on the page or the end of the agent's call ends the call itself.

    python wa_chrome.py hangup   click the end-call button in every WhatsApp Web page; exit 0 if one was clicked
    python wa_chrome.py answer   click the accept button of a ringing call, then wait until the call is on; exit 0 if so
    python wa_chrome.py state    print ringing, call, idle (what WhatsApp Web shows now) or unknown (it could not be
                                 read); exit 0
    python wa_chrome.py buttons  list the buttons WhatsApp Web shows now (to adjust the labels below after a UI change)

Only talks to 127.0.0.1. Nothing is recorded or stored."""
import json
import socket
import sys
import urllib.error
import urllib.request

import websocket

PORT = 9229
# the end-call button's accessible name in the languages WhatsApp Web may run in (matched case-insensitively)
END_CALL = (r"end call|end the call|hang up|leave call|anruf beenden|anruf verlassen|auflegen|^beenden$|raccrocher|"
            r"terminer l.appel|quitter l.appel|fin de l.appel|^terminer$")

# the accept and decline buttons of a ringing call; a ringing call shows both (an "Accept" alone may be another dialog)
ACCEPT = r"^(accept|accept call|answer|answer call|annehmen|anruf annehmen|accepter|accepter l.appel|r[ée]pondre)$"
DECLINE = (r"^(decline|decline call|ignore|ignore call|reject|reject call|ablehnen|anruf ablehnen|ignorieren|"
           r"refuser|refuser l.appel|rejeter|rejeter l.appel|ignorer|ignorer l.appel)$")
ACCEPT_ICON = '[data-icon*="call-accept"], [data-icon*="accept-call"], [data-icon*="call-answer"], [data-icon*="answer-call"]'
DECLINE_ICON = '[data-icon*="call-decline"], [data-icon*="decline-call"], [data-icon*="call-reject"]'
END_ICON = '[data-icon*="call-end"], [data-icon*="end-call"], [data-icon*="hangup"]'

# A ringing call: an accept button with a decline button (or the hang-up glyph some toasts use for decline) in the
# same small container. Buttons inside chat messages never count: a message with "Accept" and "Decline" reply buttons
# is not a call, and a click there would send a reply.
STATE = r"""
(() => {
  const name = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '').trim();
  const inChat = el => !!el.closest('.message-in, .message-out, [data-id], [role=row]');
  const button = el => el && el.closest('button, [role=button]');
  const all = (root, re, icons) => {
    const rx = new RegExp(re, 'i');
    const named = [...root.querySelectorAll('button, [role=button]')].filter(b => rx.test(name(b)));
    const drawn = [...root.querySelectorAll(icons)].map(button).filter(Boolean);
    return [...new Set([...named, ...drawn])].filter(b => !inChat(b));
  };
  const near = (el, re, icons) => {
    for (let p = el.parentElement, i = 0; p && i < 5; p = p.parentElement, i++) {
      const hit = all(p, re, icons).find(b => b !== el && !b.contains(el));
      if (hit) return hit;
    }
    return null;
  };
  for (const accept of all(document, %s, %s)) {
    if (near(accept, %s, %s) || near(accept, '(?!)', %s)) {
      if (%s) { accept.click(); return JSON.stringify('accepted:' + (name(accept) || 'icon')); }
      return JSON.stringify('ringing');
    }
  }
  return JSON.stringify(all(document, %s, %s).length ? 'call' : 'idle');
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
                result = msg.get("result") or {}
                value = (result.get("result") or {}).get("value")
                if "exceptionDetails" in result or value is None:  # the page could not be read: never "no call"
                    raise RuntimeError(f"page script failed: {str(msg)[:200]}")
                return json.loads(value)
    finally:
        ws.close()


def state(click: bool = False) -> str:
    """ringing, call or idle over every WhatsApp page (ringing wins); with click, a ringing call is accepted and the
    answer is accepted:<button>. No agent Chrome (connection refused): idle. A page or the DevTools list that could not
    be read: unknown, so a slow moment during a call never reads as the caller having hung up."""
    try:
        targets = pages()
    except (socket.timeout, TimeoutError):
        return "unknown"
    except urllib.error.URLError as e:
        return "unknown" if isinstance(e.reason, (socket.timeout, TimeoutError)) else "idle"
    except OSError:
        return "idle"
    expr = STATE % (json.dumps(ACCEPT), json.dumps(ACCEPT_ICON), json.dumps(DECLINE), json.dumps(DECLINE_ICON),
                    json.dumps(END_ICON), "true" if click else "false", json.dumps(END_CALL), json.dumps(END_ICON))
    seen, failed = [], False
    for t in targets:
        try:
            seen.append(evaluate(t, expr) or "idle")
        except Exception:  # a page that closed meanwhile, a stall, a re-render
            failed = True
    for want in ("accepted:", "ringing", "call"):
        hit = [s for s in seen if s.startswith(want)]
        if hit:
            return hit[0]
    return "unknown" if failed else "idle"


def answer(timeout: float = 6.0) -> bool:
    """Accept the ringing call and wait until the ringing is gone: the call is on (its end-call button, or an in-call
    view whose labels are not known here). False when nothing rang or the ringing stayed."""
    import time
    got = state(click=True)
    if not got.startswith("accepted:"):
        print(f"wa_chrome: no ringing call to answer ({got})")
        return got == "call"
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        now = state()
        if now == "call" or now == "idle":
            print(f"wa_chrome: answered the call ({got[9:]})" + ("" if now == "call" else "; no end-call button seen"))
            return True
        time.sleep(0.2)
    print(f"wa_chrome: pressed {got[9:]}, but the call still rings after {timeout:.0f} s")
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
