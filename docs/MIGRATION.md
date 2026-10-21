# Migration — `npc_mind.js` → the `mind` organ (spec §15, ruling D8)

This records how the shipped legacy engine became the `mind` organ, why it was
**wrapped rather than rewritten**, and where each legacy-shaped area landed —
so nobody has to re-derive the seam.

## Principle

> All 221 tests stay green through migration; behavioral rewrites of shipped
> psychology are out of scope (spec §15, CLAUDE.md).

The psychology in the legacy engine is the ratified `mind` organ (§7). Every
change to it has been **additive** (new methods, nothing re-tuned), and the 174
legacy tests plus the 47 demo tests run unchanged.

## S1 — the wrap

- `src/persona.js` — `Persona.from(data, opts)` / `.serialize()` /
  `Persona.load(file)` / `.save(file)`. The facade retires `NPCMind` as a
  *public* name (D1): callers construct a `Persona`; the mind is `persona.mind`.
- The `mind` organ maps to the file as `{ personality, moralCharacter, config,
  state }` (§12.3):
  - **template** → `state: null`; the facade builds a fresh mind from
    `personality` + `moralCharacter` + `config`, with a fenced voice brief
    composed from structured `sheet` fields (§5.2).
  - **snapshot** → `state` carries the engine's `serialize()` blob verbatim;
    the facade restores it via `Mind.deserialize(config, state)`.
  - `willpower.max` is **not** stored — it is recomputed from `personality` on
    load (unchanged legacy behavior).
- The I3 gap the legacy `deserialize` leaves (it drops unknown fields and never
  checks versions) is closed in the new layer, not the engine: fail-closed on
  unknown `format`/`ruleset` majors (`src/format.js`), namespaced-unknown-field
  preservation (`x-…` / dotted keys), and coded findings with JSON pointers
  (`src/errors.js`).
- R6 finalized: the discriminator is `twd.persona/1`, the on-disk extension is
  `.pfile` (`src/format.js` is the single source of truth).

## Rename (D1) — done in S3

1. The engine moved to `src/mind.js`; `class NPCMind` → `class Mind`.
2. `legacy/npc_mind.js` is a thin shim: `module.exports = require("../src/mind.js")`.
   The exported api aliases `NPCMind: Mind` and the browser globals set both
   `root.Mind` and `root.NPCMind`, so the 6 legacy suites, `tone_calibration.js`,
   `tools/`, and the demo's `window.NPCMind` all resolve unchanged.
3. `src/persona.js` requires `./mind.js` and uses `Mind`.

Follow-up (not blocking): the demo build-step that embeds the framework into
`demo/npc_mind_chat.html` should point at `src/mind.js` when the demo slice (S7)
next touches it. The committed html embeds its own copy and is unaffected.

## Legacy-shaped areas — where each landed

| Area | Now | Slice |
|---|---|---|
| Runtime envelope | clock, cooldowns, `activeEffects` w/ typed Expiry, per-audience `disclosures`, serialized `rng` — on every instance | ✓ S2 (§8, §12.3) |
| `advanceTime` | additive engine drift (`_driftTick`) + facade clock/expiry orchestration; `tick()` unchanged | ✓ S2 (§7.4) |
| Relationship map | per-`instanceId` map, anchor pattern, actor-attributed stimuli, neutral-anchor eviction; `relationship` getter keeps the legacy player view | ✓ S3 (§7.2) |
| Body organ + bridge | `src/body.js` d20 block + capability table; `src/bridge.js` single derivation (I6) | ✓ S3 (§11, I6) |
| Key-event ledger | hard cap 12, importance→recency eviction, no immortal class | ✓ S3 (§7.3, R10) |
| `combatStance` / `chooseIntent` | `mind.combatStance` + `Repertoire.chooseIntent` (deterministic, mercy gate, CoreIntents), `src/condition.js` evaluation | ✓ S4 (§9.1–9.2, I7) |
| Resolution | quarantined default d20 Judge, §10.4 commit pipeline, headless encounter + ReplayManifest | ✓ S5 (§10, I1, I5) |
| Disclosures | prompt-side gate evaluation per audience (`src/prompt.js`) | ✓ S6 (§6.2–6.3, I2) |
| The turn | `persona.runTurn()` state machine (§9.4); `persona.respond()` stays as the direct legacy delegate | ✓ S6 |
| `tone_calibration.js` | tone items only → gains intent items | S8 (§15) |

## Invariants this migration must never break

- **I1** — the mind never adjudicates; `rollEvents()` returns events, the host
  applies them. Preserved (untouched).
- **I3** — semantic round-trip; unknown majors fail closed. Added by the facade.
- **§15** — the 221 legacy + demo tests green throughout. `node tests/run_all.js`
  runs them all (the 47 demo tests need jsdom; they are reported as SKIPPED,
  never counted, without it).
