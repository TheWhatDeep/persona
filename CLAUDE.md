# CLAUDE.md — Persona

## What this is
A self-contained AI-powered game character framework: one portable `.persona` file (sheet,
mind, body, repertoire) plus a zero-dependency runtime. The psychology engine is already built
and shipping (`legacy/npc_mind.js`, 174 tests); this repo builds the full Persona around it.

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
- **Current slice: S1** — schema, version triple, identity, trust modes, reference validator
  with fixtures, load/save. Pure deterministic code, zero AI involvement.
- Constants chosen by argument get a `// TUNING:` comment — they are candidates for the
  demo-gate tuning pass, not settled truths.
- When handing the founder manual snippets, prefer complete file replacements over fragments.
- Plain, honest reporting. State what was verified, what wasn't, and what broke. No premature
  victory claims.

## Layout
- `docs/` — the constitution, review resolutions, spec history, character bibles
- `legacy/` — the shipped mind (`npc_mind.js`), calibration harness, and their 6 test suites;
  S1 migrates this behind the `Persona` facade
- `demo/` — the medieval chat harness (framework embedded via build-step injection) + 3 jsdom
  suites (`NODE_PATH` or dev-dep jsdom required)
- `src/`, `tests/` — the v2.0 build targets

## Verification quick-reference
```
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
