# PERSONA — Specification v2.0
### A self-contained AI-powered character: the sheet, the mind, and the runtime that makes it breathe.
**Status: RATIFIED BUILD CONSTITUTION.** Survived two adversarial external reviews (37 findings
assessed and resolved — see PERSONA_REVIEW2_RESOLUTIONS.md). All ten open questions ruled.
Amendments now require the same debate-then-ratify process that produced this document.

---

## 0. Vision

A `.persona` file is a D&D character sheet for the AI age — plus the DM's-brain-for-that-one-
character. One portable document defines a complete person: history, gated secrets, personality,
morality, d20 stats, spells, and the things they will never do. A zero-dependency engine runs
them: feeling, remembering, choosing, breaking or holding when the sword comes out. Drop the
file into any game, wire any model behind it, get *the same person*.

**Positioning.** Against cloud NPC platforms (Inworld, Convai, NVIDIA ACE): deterministic
psychology the model cannot corrupt, a local file, any model, no SaaS, no lock-in. They sell
subscriptions to a puppet show; we publish the sheet format and the puppet.

**The game is the demo.** The Broken Chapel exists to make a developer need this in five minutes.

---

## 1. Constitution

### 1.1 Founding rulings (D-series)

| # | Ruling |
|---|--------|
| D1 | The entity is **`Persona`**; the psychology is its **mind organ** (`NPCMind` retired as a name). |
| D2 | Organs: `sheet` (identity), `mind` (psychology), `body` (stats/HP), `repertoire` (actions/spells). |
| D3 | Stats are **d20-native**: STR/DEX/CON/INT/WIS/CHA, AC, HP, d20 + modifier vs. DC. |
| D4 | **Trial-chamber adjudication**: Personas generate *intent* (the lawyer's case); exactly **one host-owned resolver** issues *all* verdicts (the judge). No Persona contains a resolver. |
| D5 | Ships: the Persona schema **+ a default d20 Judge** — injectable, overridable, quarantined. |
| D6 | **The AI voices and classifies; the engine owns every number.** |
| D7 | This spec covers full v1, all four organs. |
| D8 | Migration from `npc_mind.js` is noted (§15), not detailed. |

### 1.2 Ratified rulings (R-series, post-review)

| # | Ruling |
|---|--------|
| R1 | Disclosure default is **`hybrid`**, including the public demo. `trusted-model` (née "persona" mode) is a labeled developer toggle carrying an explicit no-confidentiality-guarantee warning. |
| R2 | The player is **not** required to be a Persona. Resolution operates on **`ActorRef`** (§10.1); players, monsters, traps, and vehicles qualify without synthetic null minds. |
| R3 | The suggest-only AI channel is **deferred to v1.1**, with guards locked now (§14). |
| R4 | Default at 0 HP is **downed**; death is an explicit host verdict. An optional `d20-death-saves` helper may ship outside the default Judge. |
| R5 | Barks fire on **significant events only**, with per-event dedup and a configurable cooldown. |
| R6 | Product name is decoupled from the format. The format discriminator is **namespaced** (placeholder `<ns>.persona/1`) and finalizes before the first public release. |
| R7 | Licensing: **CC0** for this specification, **MIT** for the reference implementation, a separate explicit license for demo characters and art. |
| R8 | **Full per-entity relationship map ships in v1.** No demo hacks. |
| R9 | Speculative single-pass action turns are **deferred to v1.1** (§14). |
| R10 | Key-event ledger: **hard cap 12**, importance-descending then recency ordering, oldest-in-lowest-importance evicts, **no immortal entries**. |

## 2. Principles

- **P1 — AI proposes, engine disposes.** The model classifies the player's tone and intent
  (against whitelists) and writes prose. It never sets a number, fires an event, or decides
  an outcome.
- **P2 — One judge per world.** Personas bring numbers and intentions; the room brings the only
  referee. Two verdicts about one act is a constitutional impossibility.
- **P3 — Self-contained entity.** Zero dependencies, browser + Node, no network except the
  injected transport. A `.persona` runs anywhere its contract is honored.
- **P4 — Deterministic core, injectable periphery.** Every seam ships a default and accepts a
  replacement: `transport`, `rng`, `extractJSON`, `resolver`.
- **P5 — One psychology drives words and swords.** The same state that shapes a sentence shapes
  a stance; the composure break that ends a fight is the machinery that ends a lie.
- **P6 — Nothing significant is forgotten.** Full serialization; consequences persist. Casual
  acquaintance fades; the moved anchor never returns to neutral (§7.2).
- **P7 — Any model can wear the mask; *mechanical* safety never depends on it.** Voicing quality
  scales with the model. State, outcomes, and validation do not. (Confidentiality guarantees
  vary by disclosure mode — §6.3 — and are labeled honestly.)

## 3. Invariants (testable promises)

- **I1** — No code path exists by which a Persona adjudicates an outcome.
- **I2** — Model blast radius per turn, stated honestly: one wrong tone's deltas; one bad
  sentence (output-guarded); one *misclassified benign-tier action* (executes; reversible by
  design of the tier); one misclassified *hostile-tier action* — which **cannot execute** from
  LLM classification alone: hostile-tier intents require the deterministic fast-path or host
  confirmation (§9.3). Invented action IDs and taboo-violating intents are rejected outright.
- **I3** — Serialize → deserialize is **semantically lossless** for all four organs plus the
  runtime envelope (§12.3). Namespaced unknown fields are preserved on round-trip; unknown
  major `format`/`ruleset` versions fail closed.
- **I4** — With the **normative null transport** (§9.6) the simulation still runs: mute, but
  feeling, drifting, fighting, and remembering deterministically. No exceptions thrown, no
  retries attempted.
- **I5** — **Mechanical determinism:** an identical **ReplayManifest** (§13) — persona snapshots,
  world snapshot, ruleset + resolver identity, ordered host inputs, clock records, serialized
  RNG streams, recorded transport outputs — replays to an identical mechanical transcript.
  **Narrative determinism** (exact prose) is explicitly not promised across live APIs.
- **I6** — The Judge emits **mechanical effects only** and never touches a mind. Psychological
  stimuli are derived from the committed state diff by the bridge, **exactly once** (§10.4).
- **I7** — Every executed intent was resolved by reference against its **authoritative registry
  at resolution time** — Persona intents against that Persona's repertoire revision, player
  actions against the host vocabulary revision. The AI can never invent an action.

## 4. Architecture

```
 ┌────────────────────────────── HOST (the world) ──────────────────────────────┐
 │  space · items · time · actors · registries · THE ONE JUDGE                  │
 │                                                                              │
 │   Persona A ─┐                                   ┌─ Persona B / player /     │
 │   sheet mind │  intent-generators (declare only) │  monster / trap:          │
 │   body  rep. │                                   │  any ActorRef             │
 │              ▼                                   ▼                           │
 │        DeclaredAttempt (registry refs + target ids)                          │
 │              ▼                                                               │
 │        ┌──────────── JUDGE ────────────┐   mechanical effects only           │
 │        └──────────────┬────────────────┘                                     │
 │                       ▼                                                      │
 │        atomic COMMIT of effects (world + bodies mutate once)                 │
 │                       ▼                                                      │
 │        fact renderer (post-commit truths)  +  BRIDGE → stimuli, exactly once │
 │                       ▼                                                      │
 │              every touched mind reacts                                       │
 └──────────────────────────────────────────────────────────────────────────────┘
              ▲ transport (injectable, recordable)  │
              └──────────── any LLM ◄───────────────┘   voice + classification only
```

## 5. Identity, lifecycle, and trust

**5.1 Two identities.** `characterId` (authored lineage, a stable URN — every faithful copy of
Maren shares it) and `instanceId` (one living runtime instance, assigned at instantiation).
Relationships, disclosures, and ledger events reference **instance ids** plus retained plain-text
descriptors. Deserialization tolerates unresolved references and accepts a host-supplied
remapping table.

**5.2 Trust model.** A downloaded `.persona` is executable prompt material.
`Persona.from(data, { trust })`:
- `"local-authored"` — full capability.
- `"untrusted-import"` — schema size budgets enforced strictly; raw prompt fragments and
  host-executable hooks disabled. **Authority-scope rule:** a character file may instruct *its
  character's voice*; it may never instruct the system, the host, or other characters. Character
  prose occupies fixed, fenced prompt sections.

**5.3 Versioning triple.** `format` (schema shape, namespaced per R6) · `ruleset`
(behavioral constants + the **normative template-materialization algorithm** — the same
template must birth the same person across engine builds; e.g. `persona-core/1.0.0`) ·
`meta.contentVersion` (the authored character). Unknown majors fail closed; migrations ship
with ruleset bumps.

## 6. Organ: `persona.sheet`

Identity and narrative constraint. Carries: `name`, `archetype`, `pronouns`, `appearance`,
`voice`, `background` (prose), `goals` (feed the purpose need), `triggers` (deterministic
keyword→delta), `lies`, `secrets`, `taboos`, `disclosure`.

**6.1 Taboos — dual-layer, explicit semantics:**

```jsonc
{ "text": "will not hold or accept a key",              // voice layer: in every prompt
  "restrict": { "all": [                                 // engine layer: validator
      { "actionIn": ["accept", "pick_up"] },
      { "targetHasAnyTag": ["key"] } ] } }
```

`restrict` is a ConditionExpr (`all`/`any`, explicitly nested). Every referenced action id, tag,
flag, and host predicate is validated at load time. The evaluator runs against the *normalized
authoritative attempt* (post registry lookup), never against model-authored text. A taboo
without `restrict` is legal but **advisory-only**, and validators warn accordingly. Never write
a hard-gate promise on soft-gate data.

**6.2 Secrets — gated, per-audience:**

```jsonc
{ "id": "S3",
  "content": "Liss died in the massacre; buried beneath the altar flag.",
  "gate": { "trust": 75, "requires": ["reciprocity"], "clock": "session" },
  "belowGate": { "mode": "lie", "ref": "no_family" },
  "onReveal": { "emotions": { "sadness": 20 }, "oneWay": true } }
```

Gates are evaluated **engine-side** from the relationship map and the tone ledger
(`"reciprocity"` = a vulnerable-classified player turn; `"warmth-now"` = kind/comforting within
3 turns; `"insight"` = host-fired). Gate windows declare their clock (§8). **Disclosure state is
per-audience**: `runtime.disclosures[secretId][instanceId]`. A public utterance may reveal a
secret only if *every listener* passes the gate; private addressing is explicit. Reveals are
one-way per listener. Secret values (e.g. a true name) live **in the secret record** and are
referenced from identity fields — never duplicated in plaintext.

**6.3 Disclosure modes:** `"hybrid"` (default, R1 — locked contents excluded from the prompt,
the *shape* included: leak-proof and still haunted) · `"need-to-know"` (contents excluded,
shape too) · `"trusted-model"` (everything in-prompt + discipline instructions; **no
confidentiality guarantee** — the label is the warning).

## 7. Organ: `persona.mind`

The shipped eight-layer psychology, carried forward with its 174 tests: tiered needs, Plutchik
emotions + dyads, mood/PANAS, Big-Five modulation, willpower/composure/resolve with despair and
learned helplessness, felt-perception (anti-spiral rule intact), the Bandura morality engine
(tiers, anchors, plasticity), working memory, topic tree, event memory, and the hardened AI
contract. v1 additions:

**7.1 `combatStance()`** → {fight, flee, yield, freeze} from existing state only:
fight ← lash-out urge, felt anger, hostile/violence morality tiers; flee ← felt fear, withdraw
urge, missing-HP fraction, safety need; yield ← despair, hopelessness; freeze ← surprise,
shutdown. **Break overrides:** panic→flee, breakdown→yield, outburst→fight(berserk),
shutdown→freeze, steeled→hold + resolve bonus. Constants set in S4, tuned at the demo gate.

**7.2 Relationship map.** Keyed by `instanceId` (default `"player"` key preserves current tests).
Stimuli carry `actorId`. Each entry runs the **anchor pattern**: live values drift toward a
per-entity anchor; *major acts move the anchor itself*. Entries carry `lastSeen`; only
factory-neutral-anchor entries are eviction-eligible. We forget only what was forgettable.

**7.3 Key-event ledger** (R10). Hard cap 12; engine-flagged from deterministic events (breaks,
violence given/received, reveals, yields, first blood; hosts may flag more); engine-templated
one-liners, no AI authoring. Ordering importance-desc then recency; oldest-in-lowest-importance
evicts; no immortal class. Rendered as "THINGS YOU WILL NOT FORGET." The tree remembers what you
talked about; the ledger remembers what happened to you.

**7.4 `advanceTime(hours)`** — finite non-negative only; applies drift-only ticks; expires
hour/session-clocked gates and effects; recorded in the replay transcript (§8, §13).

**7.5 Wound whispering.** Brief lines in the never-numbers discipline:
*unhurt / bruised / bleeding / badly wounded / at death's door*.

## 8. Clocks

```ts
interface PersonaClock { turn: number; round: number; elapsedHours: number; sessionId: string }
type Expiry = { clock: "turn" | "round" | "hours"; at: number } | { clock: "session" }
```

Four domains, never conflated: **turn** (one conversational exchange), **round** (one combat
beat), **hours** (fictional wall-clock, moved only by `advanceTime`), **session** (host-scoped).
Every duration-bearing thing — effects, cooldowns, gate windows — declares its clock. The engine
never reads `Date.now()`; elapsed time is always an explicit, replay-recorded input.

## 9. Organ: `persona.repertoire` & the turn pipeline

**9.1 Entries** (validated data; the AI can never invent one — I7):

```jsonc
{ "id": "bar_door", "kind": "utility",
  "targeting": { "kind": "entity", "min": 1, "max": 1, "filters": ["door"] },
  "requires":  { "all": [ { "hostPredicate": "door.exists" } ] },
  "effects":   [ { "type": "environment.flag", "flag": "door_barred" } ],
  "cost": null, "cooldown": null,
  "tags": ["defensive", "escape"], "useWhen": "danger outside; buying time" }
```

`targeting` is a TargetSpec (`kind`: self/entity/item/location; min/max; range; filters).
`requires`/`forbids` are ConditionExprs; host predicates are registered by stable id and checked
at compatibility validation (§12.2). Dice strings obey the bounded grammar (§12.1).
**CoreIntents** — `hold`, `yield`, `freeze`, `attempt_escape` — are non-authorable engine
intents every actor possesses; `yielded`, `escaped`, `downed`, `dead` are explicit states with a
**condition→capability table** (downed: mayAct ✕ / maySpeak ✓; dead: neither; yielded:
mayAttack ✕). Intent = `{ actionId, targetIds }`.

**9.2 Deterministic selection.** `chooseIntent(context)`: filter by usability (costs, cooldowns,
TargetSpec satisfaction, requires/forbids, capability table) → score by stance-tag alignment +
situational modifiers (low HP favors defensive; target yielded invokes the mercy gate:
moralState ≥ +40 will not strike downed/yielding targets; ≤ −80 may) → top pick, seeded rng
among near-ties. Zero AI.

**9.3 Risk-tiered player-action authorization** (resolves review #1). The host vocabulary tags
each action `risk: "benign" | "hostile"`. Deterministic fast-path parses of explicit input
execute directly at any tier. **LLM-classified** intents: benign tier executes; hostile tier
returns `{ status: "confirmation_required", intent }` to the host (policy-configurable UX —
a confirm chip, or auto-accept for bold hosts, but the default is confirmation). "Good morning"
can never draw blood.

**9.4 The two-call action turn — as a state machine** (resolves review #12):

```
RECEIVED → CLASSIFIED → INTENT_VALIDATED → RESOLVED → EFFECTS_COMMITTED
        → MIND_UPDATED → VOICED → COMPLETE
```

Turn and resolution ids throughout; mechanical commitment occurs **exactly once**; call 2 is
voice-only and side-effect-free, fed post-commit facts and the post-stimuli mind. If call 2
fails: return the committed outcome with `reply: null` or a deterministic templated line; a
voice retry never re-runs classification, resolution, events, or stimuli. New input during a
pending turn queues or rejects per host policy — it never interleaves. Pure-speech turns skip
RESOLVED/COMMITTED and remain one call.

**9.5 Barks** (R5): significant events only (first blood, break, yield, kill, flee), per-event
dedup, configurable cooldown, silence on transport failure.

**9.6 Normative null transport** (makes I4 testable): every voice/classification call returns
`{ tone: "neutral", reply: null, intent: null }`; zero retries; deterministic triggers, host
actions, combat selection, and all state dynamics run unaffected; callers receive structured
results, never exceptions.

## 10. Resolution — the Judge

**10.1 ActorRef** (R2): `{ id, sheet: SheetRef, body: BodyRef, repertoire?: RepertoireRef }` —
what the Judge reads. Personas satisfy it; so do players, monsters, traps.

**10.2 DeclaredAttempt** (resolves review #5): attempts carry **references**, not objects:

```ts
{ attemptId, actorId,
  actionRef: { registry: "persona" | "host", actionId, revision },
  targetIds: string[] }
```

A mandatory pre-resolution validator (or the Judge itself) re-looks the action up from the
authoritative registry at resolution time. Guards accidental drift; keeps replay logs compact.

**10.3 Typed Verdict** (resolves review #4):

```ts
{ resolutionId,
  status: "resolved" | "invalid" | "cancelled",
  costs: Effect[],                       // paid even on failure where rules say so
  outcomes: [ { targetId?, result: "critical"|"success"|"partial"|"failure",
                rolls: RollRecord[], effects: Effect[] } ] }
```

No free-form facts from the resolver. **Narration truths are rendered post-commit from the
actual state diff** — the engine never narrates what didn't happen, even to itself.

**10.4 The commit pipeline** (resolves review #3; the single derivation boundary):

```
verdict = judge.resolve(attempt)            // mechanical only — never touches a mind
diff    = host.commitAtomically(verdict)    // world + bodies mutate exactly once
facts   = renderFacts(diff)                 // canonical, post-commit
stimuli = bridge.deriveStimuli(diff)        // harmed/protected/… derived EXACTLY ONCE
minds.apply(stimuli)                        // every touched mind reacts
```

**10.5 The default d20 Judge** (D5): d20 + modifier vs. AC/DC, nat-20 crits, saves,
advantage/disadvantage, optional DEX initiative helper, cost/cooldown application, TargetSpec
enforcement, the **no-progress rule** (suspend/end an encounter after N consecutive rounds with
no HP/position/resource/condition/allegiance change). Quarantined module; fully replaceable by
any function honoring the contract. Death saves are **not** in it (R4) — an optional helper
module offers them through the same typed effect interface.

## 11. Organ: `persona.body`

d20 stat block: `abilities` (modifiers computed, never stored), `hp {current,max,temp}`, `ac`,
`speed`, `proficiency`, `saves`, `skills` (**values are total bonuses**), `conditions`,
`resources`. API: `applyDamage(n, type, actorId)`, `heal`, `addCondition`, `hpFraction`.
0 HP → `downed` (R4).

**Mind-body bridge** (deterministic, both directions — stimuli derived only via §10.4):
damage → `harmed` (actor-attributed) + pain proportional to damage/maxHP; HP < 25% floors the
safety need; conditions map to state (frightened → fear floor 60; poisoned → pain + fatigue);
stance and break overrides select behavior; mercy/cruelty gating from morality tiers; *steeled*
grants a save bonus; deep despair penalizes fight.

## 12. Validation, format, conformance

**12.1 Bounded dice grammar** (a zero-dependency parser is a security boundary):

```ebnf
damage := dice { ("+" | "-") term }
dice   := int "d" int        // 1 ≤ count ≤ 20 ; die ∈ {4,6,8,10,12,20,100}
term   := int | ability      // int within finite bounds
```

Plus normative limits: string lengths, list counts, nesting depth, finite numbers, no NaN/∞.
Cross-field validation: duplicate ids, dangling `lies.ref`, unknown gate tokens, missing
resources, HP bounds, unknown effects/conditions — structured errors with codes + JSON pointers.

**12.2 Capability negotiation** (resolves review #16):

```jsonc
"requires": { "ruleset": "persona-core/1",
              "effects": ["damage", "ac_bonus", "environment.flag"],
              "conditions": ["frightened", "downed"],
              "hostPredicates": ["door.exists"] }
```

`Persona.validateAgainst(hostCapabilities)` returns errors/warnings/unsupported-optionals
**before runtime**. Loading fine and dying in combat is a banned failure mode.

**12.3 File layout** (template vs snapshot, one schema):

```jsonc
{ "format": "<ns>.persona/1",            // namespace finalizes pre-release (R6)
  "ruleset": "persona-core/1.0.0",
  "meta": { "name": "Maren", "contentVersion": "1.0.0", "author": "…", "license": "…" },
  "identity": { "characterId": "urn:persona:<author>:maren", "instanceId": null },
  "requires": { … },
  "sheet": { … }, "body": { … }, "repertoire": [ … ],
  "mind": { "personality": { … }, "moralCharacter": 10, "config": { … }, "state": null },
  "runtime": null }                      // null = template; populated = snapshot
```

The runtime envelope (snapshot form) carries: `clock`, per-entry cooldowns, `activeEffects`
(with source + typed Expiry), per-audience `disclosures`, serialized `rng`
(`{ algorithm, state }`). The Judge is never in the file — it belongs to the room (D4).

**12.4 Conformance deliverables — v1 gate** (resolves review #22, phased): normative
machine-readable schema; reference validator (error codes, JSON pointers); valid/invalid
fixtures; **golden deterministic transcripts** for combat and action turns; a minimal Node +
browser quickstart (load → validate → act → resolve → commit → serialize). v1.1: the
compatibility test runner for third-party resolvers and transports.

## 13. Replay & determinism

The framework ships the pieces — serializable RNG streams, the **recording-transport wrapper**,
resolver identity strings — and the **ReplayManifest format**; the host assembles manifests:

```ts
{ ruleset, resolver: { id, version, hash? },
  initialWorldSnapshot, orderedHostInputs, clockInputs,
  rngStreams, transportLog }
```

Identical manifest ⇒ identical mechanical transcript (I5). Prose may differ; dice never do.

## 14. Deferred to v1.1 — with conditions locked now

- **Speculative action turns** (R9): designed only against the typed outcome taxonomy
  (`critical/success/partial/failure/invalid` branch replies), with post-resolution premise
  guards and mute-or-second-call fallback. Two-call latency/token data from the demo first.
- **Suggest-only AI channel** (R3): bounded vote weight; replay-logged; constitutionally unable
  to override taboo or mercy gates; I2 revised to acknowledge the influence when it lands.
- Compatibility test runner; ledger storage/render split; `d20-death-saves` helper module.

## 15. Migration (noted, per D8)

`npc_mind.js` becomes the mind organ behind the `Persona` facade; 174 tests carry with renames;
the harness re-plumbs at the demo slice; `tone_calibration.js` gains intent items. Detailed plan
is S1 work.

## 16. Demo-gate: The Broken Chapel

Maren (full bible, **hybrid disclosure** per R1) + the traveler (hedge-mage; wants shelter and
the strongbox) + optionally the gaunt (feral mind: fear and hunger only). Harness gains a second
persona, combat UI, five-object economy. **Gate:** in five minutes a developer can (a) talk
someone out of a fight, (b) into one, (c) break someone and see it persist next session,
(d) export the `.persona` and reload the same person elsewhere. Not compelling ⇒ stop and ask
why before building further.

## 17. Slice plan (tests-first; re-cut for v2.0)

| Slice | Contents | Proves |
|---|---|---|
| S1 | Format: schema, version triple, identity, trust modes, validator + fixtures, load/save | I3, §5, §12 |
| S2 | Clocks + runtime envelope + advanceTime + serialization of durations/cooldowns/disclosures | §8, I3 |
| S3 | Body + capability table + **bridge (single derivation)** + relationship map (anchors) + ledger | §7, §11, I6 |
| S4 | Repertoire: TargetSpec/ConditionExpr/dice grammar + combatStance + chooseIntent + CoreIntents | §9.1–9.2, P5 with zero AI |
| S5 | Default Judge: typed Verdict, commit pipeline, no-progress rule; headless two-actor combat; **first golden transcripts** | D4, D5, I1, I5, I6 |
| S6 | Turn state machine: risk tiers, two-call idempotency, null transport, per-audience disclosure in prompts | §9.3–9.6, I2, I4 |
| S7 | The Broken Chapel demo + quickstart | §16, the gate |
| S8 | Barks, calibration v2 (intent items), conformance polish | R5, §12.4 |

---

*One judge per world. One mind per mask. Nothing significant forgotten.*
