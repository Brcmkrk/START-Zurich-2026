# Offline replay recordings (#23)

Only **recorded engine output** lives here. Nothing in this folder is written by hand or invented by the frontend.

| File | What it is | Where it comes from |
|---|---|---|
| `zh-1971-flu-zoster.request.json` | The fictional request sent to the engine | Captured from the replay rehearsal on 2026-12-05; the same request is also documented by the decide contract example. |
| `zh-1971-flu-zoster.de.decision.json` | The engine's German answer to that request | Captured from `POST http://127.0.0.1:8000/api/decide` on 2026-12-05 with `rules_version=datapack-2026-12-02 / engine 0.1.0`. It is a live engine response, including the citations returned by the engine; the data pack itself is not committed. |

The UI always shows a replayed decision with a "Demonstration data" badge and a sentence naming the fixed fictional
person it belongs to, so it is never mistaken for an assessment of the person at the counter.

To add a recording, run the real engine (`backend/`) with a fictional request, save the request and the response side
by side here, verify the response's `rules_version`, and list them in this table and in `../replay.ts`. Never hand-edit
the response to make a demo outcome look better.
