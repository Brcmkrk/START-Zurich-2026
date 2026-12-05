# Plan

## The approach (works for any case)
The tool finishes one real task for the partner's user (an email becomes a quote, a sensor reading becomes a
closed delivery, a call becomes a booking). The AI model reads the messy input and proposes an action. A short
deterministic check then approves it, declines it, or asks a person, and shows the evidence it used.

On stage a judge changes one fact and the room watches the decision change. The partner sees something they could
pilot on Monday; the audience sees something alive that is hard to fake.

If the case is pure performance (speed something up, beat a benchmark), we reproduce the partner's baseline first
and spend the time beating it under the same check.

## Choosing the case (ranking closes Friday 20:15)
Ask each partner: "Can you show us one input your user receives, the action they need to finish, and how you would
tell it was done correctly?" Score each case 0 to 2 on: real input supplied; one named user and decision; a live
flip moment; our team's edge; few other teams will want it. Rank by total.

## Stack
What we built (engine on branch `task/2-engine`):

| Part | Built |
|---|---|
| Decision engine | Python, standard library HTTP server (no install needed): `GET /api/meta`, `POST /api/decide`, `POST /api/ask`, `POST /api/booklet/read`. Coded rules with citations; `/api/ask` reads counter questions with rules, no model call. Optional decision log: one JSON line per decision when `DECISION_LOG` is set |
| Model | Only the booklet reader uses one: a local vision model through Ollama on `127.0.0.1` (default `qwen3-vl:4b-instruct`). Cloud providers and cloud models are refused, with no override |
| Frontend | React, TypeScript, Vite; counter screen as the landing view |
| Voice | Local phone loop in `voice/`: faster-whisper, Piper voices, de/fr/en with a fixed language per call; calls the same engine |

Pre-case plan (Friday, kept for history; not what we built): FastAPI + SQLite with every decision logged, a cloud
model API, an ElevenLabs voice agent, a GPU for fine-tuning if needed.

## Timeline
| When | Must be true |
|---|---|
| Fri 20:00-21:00 | Brief read twice; `docs/CASE.md` filled; tasks created; contract drafted in `contracts/` |
| Fri 21:00-24:00 | One real partner input goes through model and check to a saved decision on a bare screen |
| Fri 24:00-Sat 08:00 | Sleep in pairs. Exception path and the flip control. Baseline measured |
| Sat 10:00-12:00 | Partner check 1: our output next to their current way. "What would you fix first?" |
| Sat 12:00-16:00 | Fix that. Measure ours and the baseline on the same inputs (units, N) |
| Sat 16:00-18:00 | Partner check 2: they choose an input and operate it. Feature freeze after |
| Sat 18:00-Sun 02:00 | Offline replay mode, demo video, deck, README, thumbnail |
| Sun 02:00-07:00 | Rehearse three times on the presenting laptop; test ZIP, repo access, video |
| Sun 07:00 | Submit (deadline 08:00) |

## Pitch (one deck for the partner round and the finale)
1. Live hook first: run the flip before any slide.
2. The partner's problem in their own numbers.
3. Demo: a normal case, a tricky case, a person stepping in.
4. Our measured number against their current way.
5. How it runs at the partner on Monday, and what a short pilot would measure.
6. Team, one line each.

## Demo safety
Offline replay switch with recorded model responses; fixed demo inputs in the repo; backup video on the desktop;
notifications off; screen mirroring tested at the venue.
