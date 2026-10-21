# CLAUDE.md — Persona

## What this is
A self-contained AI-powered game character framework: one portable `.pfile` (format
`twd.persona/1`: sheet, mind, body, repertoire) plus a zero-dependency runtime. The psychology
engine is already built and shipping (now `src/mind.js`, 174 legacy tests); this repo builds
the full Persona around it.

## The law
- **`docs/PERSONA_SPEC.md` is the ratified constitution.** The D-series and R-series rulings,
  principles P1–P7, and invariants I1–I7 are immutable in code. If a task appears to require
  violating or amending any of them: STOP and surface it to the founder. Do not improvise
  architecture.
- **AI proposes, engine disposes.** The model classifies tone/intent against whitelists and
  writes prose. It never sets a number, fires an event, or decides an outcome. No exceptions,
  no matter how convenient.
- **One judge per world.** No Persona ever contains a resolver. The Judge is a quarantined
  module that emits mechanical effects only; psychological stimuli are derived from committed
  diffs by the bridge, exactly once (I6).
- **Zero dependencies in shipped artifacts.** Dev tooling (jsdom, bundler) may be dev-deps;
  the built framework and demo must run standalone in browser + Node.

## Working rules
- **Tests first, and never claim green without running them.** `node <suite>` before any
  "passing" statement. All 221 legacy tests must stay green through migration — behavioral
  rewrites of shipped psychology are out of scope (spec §15).
- **Branch per slice**: `slice/s1-format`, `slice/s2-clocks`, … per the plan in spec §17.
  One slice per branch; a slice is done when its "proves" column has tests.
- **S1 (done)** — the `.pfile` format: `twd.persona/1` discriminator (R6 finalized,
  `src/format.js`), version triple, identity, trust modes + budgets (`src/limits.js`),
  reference validator with fixtures, load/save. Pure deterministic code, zero AI involvement.
- **S2 (done)** — clocks (`src/clock.js`), serializable rng (`src/rng.js`), engine
  `advanceTime` (additive; `tick()` unchanged), runtime envelope + expiry in the facade.
- **S3 (done)** — body organ + capability table (`src/body.js`), single-derivation bridge
  (`src/bridge.js`, I6), relationship map with anchors + key-event ledger (in `src/mind.js`),
  and the D1 rename (`NPCMind`→`Mind`, engine now at `src/mind.js` with a shim).
- **S4 (done)** — ConditionExpr evaluation + TargetSpec (`src/condition.js`; its `LEAF_KEYS`
  is the validator's whitelist too), `combatStance` (mind), `Repertoire`/`chooseIntent`/
  CoreIntents (`src/repertoire.js`). Deterministic, zero AI (§9.1–9.2, P5, I7).
- **S5 (done)** — default d20 Judge (`src/judge.js`, quarantined, injectable), typed Verdict,
  `rollDice`, commit pipeline (`src/commit.js`, §10.4), headless N-actor combat + no-progress
  + ReplayManifest (`src/encounter.js`), golden transcript (`fixtures/golden/`; regenerate
  only deliberately, via `regen_duel.js`) (D4, D5, I1, I5, I6).
- **S6 (done)** — turn state machine (`src/turn.js`): risk-tiered authorization, two-call
  idempotency, intent validation (invented/taboo rejected); null transport + recorder
  (`src/transport.js`, I4); per-audience disclosure prompts (`src/prompt.js`, §6.2–6.3, I2).
- **Current slice: S7** — the Broken Chapel demo + quickstart (§16, the gate). Live-model
  flying happens in the claude.ai harness, not here.
- `.pfile` conventions the engine honors: ability keys lowercase (read case-insensitively);
  `saves` is a proficient list or a total-bonus map, kept as authored; a repertoire entry may
  carry `toHit` + entry-level `damage` dice instead of a `damage` effect. The facade's default
  trust is `untrusted-import` — pass `trust: "local-authored"` for authored content.
- Constants chosen by argument get a `// TUNING:` comment — they are candidates for the
  demo-gate tuning pass, not settled truths.
- When handing the founder manual snippets, prefer complete file replacements over fragments.
- Plain, honest reporting. State what was verified, what wasn't, and what broke. No premature
  victory claims.

## Layout
- `docs/` — the constitution, review resolutions, spec history, character bibles
- `legacy/` — the calibration harness (`tone_calibration.js`), the 6 shipped test suites, and a
  compat shim `npc_mind.js` re-exporting `src/mind.js` (the mind organ moved there in S3, D1;
  see `docs/MIGRATION.md`)
- `demo/` — the medieval chat harness (framework embedded via build-step injection) + 3 jsdom
  suites (`NODE_PATH` or dev-dep jsdom required)
- `fixtures/` — `.pfile` fixtures (`valid/`, `invalid/` + `_manifest.json`) and `golden/`
- `tools/` — token/latency benchmarks (`latency_probe.js --live` costs money)
- `examples/quickstart.js` — load → validate → instantiate → decide → serialize
- `src/`, `tests/` — the v2.0 build targets

## Verification quick-reference
```
node tests/run_all.js                   # 771 (+47 demo when jsdom resolves; SKIPPED otherwise)

# S1 format layer (266)
node tests/test_format.js               # 33
node tests/test_validate.js             # 100
node tests/test_dice.js                 # 79 (incl. deterministic rollDice)
node tests/test_persona.js              # 54 (incl. I3 round-trip)
node examples/quickstart.js

# S2 clocks + runtime envelope (67)
node tests/test_clock.js                # 20
node tests/test_rng.js                  # 11
node tests/test_advance_time.js         # 12 (engine advanceTime; tick unchanged)
node tests/test_runtime_envelope.js     # 24

# S3 body + bridge + relationship map + ledger (87)
node tests/test_body.js                 # 25
node tests/test_relationship_ledger.js  # 28
node tests/test_bridge.js               # 16 (single derivation, I6)
node tests/test_body_facade.js          # 18

# S4 repertoire + selection (61)
node tests/test_condition.js            # 33
node tests/test_combat_stance.js        # 12
node tests/test_repertoire.js           # 16 (incl. maren.pfile through the facade)

# S5 Judge + commit + headless combat (43)
node tests/test_judge.js                # 19
node tests/test_commit.js               # 10
node tests/test_encounter.js            # 14 (golden transcript, I5/I6, no-progress)

# S6 turn state machine + transport + disclosure (57)
node tests/test_transport.js            # 10
node tests/test_turn.js                 # 29
node tests/test_prompt.js               # 18

# tools (16)
node tools/tests/test_token_audit.js    # 16

# legacy mind organ (174, unchanged through migration)
node legacy/tests/test_npc_mind.js      # 47
node legacy/tests/test_willpower.js     # 32
node legacy/tests/test_felt_layer.js    # 25
node legacy/tests/test_morality.js      # 36
node legacy/tests/test_ai_contract.js   # 25
node legacy/tests/test_calibration.js   # 9
node demo/tests/test_chat_harness.js    # 22 (jsdom)
node demo/tests/test_drawer.js          # 5  (jsdom)
node demo/tests/test_playtest_tools.js  # 20 (jsdom)
```

## What does NOT happen in this repo
Live-model flying (sorties, tone calibration runs, Chapel playtests) happens in the claude.ai
harness, where the keyless artifact transport lives. Design debates, spec amendments, and
ratifications happen with the founder in chat. This repo builds; it does not legislate.
