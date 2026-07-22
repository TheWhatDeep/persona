# Persona

A self-contained AI-powered game character: one portable `.persona` file — sheet, mind, body,
repertoire — plus a zero-dependency runtime that makes it breathe. Any game, any model, no SaaS.

- **Constitution:** `docs/PERSONA_SPEC.md` (v2.0, ratified)
- **Instructions for agents:** `CLAUDE.md`
- **Shipped psychology (pre-migration):** `legacy/npc_mind.js` — 174 tests
- **Live demo harness:** `demo/npc_mind_chat.html` (open in claude.ai for the keyless transport)

Dev setup: Node 18+. `npm i -D jsdom` for the demo suites. Run any test with `node <path>`.
Current slice: **S1 — the format layer** (spec §17).
