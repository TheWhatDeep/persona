# PERSONA — Specification v1.1-draft
### A self-contained AI-powered character: the sheet, the mind, and the runtime that makes it breathe.
**Status: FOR DEBATE. Amended after external model review (5 findings assessed: 4 adopted in some form, 1 redesigned). Open questions in §15 still await rulings. No code until they're ruled on.**

---

## 0. Vision

A `.persona` file is a D&D character sheet for the AI age — plus the DM's-brain-for-that-one-character.
One portable document that says who someone is (history, secrets, personality, morality, stats,
spells, the things they will never do) and an engine that runs them: feeling, remembering, gating
their secrets, choosing their actions, breaking or holding when the sword comes out. Drop the file
into any game, wire any model behind it, and get *the same person*.

**Positioning.** AI-NPC platforms exist (Inworld, Convai, NVIDIA ACE). They are cloud services:
prompt orchestration behind an API, vendor-locked, opaque. Persona is the opposite by constitution:
deterministic psychology the model cannot corrupt, zero dependencies, a local file, any model,
no SaaS, no lock-in. They sell subscriptions to a puppet show; we publish the sheet format and
the puppet.

**The game is the demo.** The Broken Chapel exists to make a developer who plays it for five
minutes need this in their own game. It gates the demo, not the product.

---

## 1. Locked rulings (constitutional — not up for debate)

| # | Ruling |
|---|--------|
| D1 | The total entity is **`Persona`**. `NPCMind` is retired as a name; the psychology becomes the **mind organ**. |
| D2 | Organs: **`persona.sheet`** (identity), **`persona.mind`** (psychology), **`persona.body`** (stats/HP), **`persona.repertoire`** (actions/spells). |
| D3 | Stats are **d20-native**: STR/DEX/CON/INT/WIS/CHA, AC, HP, d20 + modifier vs. DC. Instantly legible to anyone who has touched D&D. |
| D4 | **Trial-chamber adjudication.** Personas generate *intent* internally (the lawyer's case, as biased as its stats allow). Exactly **one host-owned resolver** issues *all* verdicts (the judge). A Persona never contains a resolver. |
| D5 | The framework ships the **Persona schema + a default d20 host resolver** ("the Judge") — injectable, overridable, quarantined from mind code. |
| D6 | **The AI voices and classifies; the engine owns every number.** Carried forward unamended from the mind's constitution. |
| D7 | Scope of this spec: **full v1, all four organs**. |
| D8 | Migration from `npc_mind.js` is **noted, not detailed** (§12). |

---

## 2. Core principles

- **P1 — AI proposes, engine disposes.** The model's authority is: classify the player's tone,
  classify the player's intent against a whitelist, and write prose. It never sets a number,
  fires an event, or decides an outcome.
- **P2 — One judge per world.** Personas bring numbers and intentions to a fight; the room brings
  the only referee. Two verdicts about one act is a constitutional impossibility.
- **P3 — Self-contained entity.** A `.persona` runs anywhere its contract is honored. Zero
  dependencies. Browser and Node. No network except the injected transport.
- **P4 — Deterministic core, injectable periphery.** Every seam ships a working default and
  accepts a replacement: `transport`, `rng`, `extractJSON`, and now `resolver`. Batteries
  included; batteries replaceable.
- **P5 — One psychology drives words and swords.** The same state that shapes a sentence shapes
  a stance. The frightened mage picks the shield spell; the composure break that ends a fight is
  the same machinery as the one that ends a lie.
- **P6 — Nothing forgets.** Full serialization of every organ. Consequences persist across
  sessions. A merchant beaten twenty sessions ago still flinches.
- **P7 — Any model can wear the mask.** Model-agnostic by contract: any transport that returns
  one JSON object per call qualifies. Voicing quality scales with the model; *safety does not
  depend on it*.

## 3. Invariants (testable promises)

- **I1** — No code path exists by which a Persona adjudicates an outcome.
- **I2** — Worst-case damage from a malicious/broken model per turn: one wrong tone's deltas,
  one *rejected* invalid intent, one bad sentence (guarded). Nothing else is reachable.
- **I3** — `Persona.serialize()` → `Persona.deserialize()` is lossless for all four organs.
- **I4** — With the AI removed (null transport), the simulation still runs: mute, but feeling,
  drifting, fighting, and remembering deterministically.
- **I5** — **Mechanical determinism:** same `.persona` + same seed + same recorded transport
  outputs ⇒ every choice, number, event, and state change replays identically. **Narrative
  determinism** (exact prose wording) is explicitly *not* promised across live API calls —
  commercial LLM endpoints are not token-deterministic even at temperature 0. The framework
  ships a **recording-transport wrapper** (a transport that logs its inner transport's I/O) so
  any session can be captured and replayed bit-exact for debugging.
- **I6** — The default resolver never mutates a mind directly; it returns effects the host applies.
- **I7** — Every intent executed was validated against the repertoire whitelist; the AI cannot
  invent an action.

---

## 4. Architecture

```
        ┌────────────────────────── HOST (the world) ──────────────────────────┐
        │  space · items · time · other entities · THE ONE RESOLVER (Judge)    │
        │                                                                      │
        │   ┌──────────── Persona A ───────────┐   ┌──────── Persona B ──────┐ │
        │   │ sheet   (who I am, secrets)      │   │ ...                     │ │
        │   │ mind    (psychology, memory)     │   │                         │ │
        │   │ body    (d20 stats, HP, wounds)  │   │                         │ │
        │   │ repertoire (actions, spells)     │   │                         │ │
        │   │ intent-generator (declares only) │   │                         │ │
        │   └───────────────┬──────────────────┘   └────────────┬────────────┘ │
        │                   │  declared attempts + stat inputs  │              │
        │                   ▼                                   ▼              │
        │              ┌─────────────────────────────────────────┐             │
        │              │   RESOLVER — single verdict per attempt │             │
        │              └─────────────────┬───────────────────────┘             │
        │                                │ outcomes (facts + stimuli)          │
        │                                ▼                                     │
        │                    fed back to every touched mind                    │
        └──────────────────────────────────────────────────────────────────────┘
                     ▲ transport (injectable)          │
                     └────────── any LLM ◄─────────────┘  (voice + classification only)
```

The mind bookends the resolver — decides to attempt, reacts to the result — and never is it.

---

## 5. Organ: `persona.sheet` — who they are

Identity and narrative constraints. The bible, made schema.

```jsonc
"sheet": {
  "name": "the Caretaker",
  "trueName": "Maren",                    // optional; may itself be a secret
  "archetype": "doorkeeper of a ruined chapel",
  "pronouns": "she/her",
  "appearance": "late forties reading heavier; hands rough from stone-work",
  "voice": "guarded, economical, no performed emotion",
  "background": "…the full history, prose…",
  "goals": [                               // feeds the purpose need (finally, content)
    { "id": "vigil", "text": "keep the threshold a working door", "weight": 5 }
  ],
  "taboos": [                              // hard behavioral constraints — dual-layer
    { "text": "will not hold or accept a key",
      "restrict": { "actions": ["accept", "pick_up"], "itemTags": ["key"] } },
    { "text": "will not abandon the chapel overnight",
      "restrict": { "actions": ["leave"], "flags": ["overnight"] } }
  ],
  "triggers": [                            // topics with fast deterministic deltas
    { "match": ["gaunt","den","passage"], "emotions": { "fear": 12, "sadness": 6 } },
    { "match": ["key","lock"],            "emotions": { "fear": 8 } }
  ],
  "lies": [
    { "id": "no_family", "line": "I never had family.", "covers": "S3" }
  ],
  "secrets": [
    { "id": "S3", "content": "Liss died in the massacre; buried beneath the altar flag.",
      "gate": { "trust": 75, "requires": ["reciprocity"] },
      "belowGate": { "mode": "lie", "ref": "no_family" },
      "onReveal": { "emotions": { "sadness": 20 }, "oneWay": true } }
  ],
  "disclosure": "hybrid"                   // see below — PROPOSED default
}
```

**Gate conditions are evaluated engine-side**, deterministically: `trust` reads the relationship;
`requires` tokens read the tone ledger the mind already keeps — `"reciprocity"` = the player has
had a `vulnerable`-classified turn this session; `"warmth-now"` = kind/comforting within the last
3 turns; `"insight"` = host-fired flag. The AI is *told* what is currently unlocked; it does not
compute gates.

**Disclosure modes** (per-persona config):
- `"persona"` — the prompt contains everything + discipline instructions (today's Maren).
  Richest foreshadowing; gates are a contract with the model.
- `"need-to-know"` — locked secret *contents* are excluded from the prompt entirely. She cannot
  leak what she does not know; she also cannot flinch at keys.
- `"hybrid"` (PROPOSED default) — locked contents excluded; the *shape* included ("you carry a
  grief and a guilt you never discuss; keys disturb you"). Leak-proof and still haunted.

**Triggers** are matched engine-side on the player's text (plain keyword match, deterministic) —
the existing trigger-topic idea from the bible, made data. **Taboos are dual-layer:** the `text`
is injected into every prompt as an inviolable line (voice layer), while the `restrict` clause is
enforced deterministically by the intent validator — an intent matching a restricted
action/itemTag/flag combination is rejected before it ever reaches the Judge (engine layer).
A taboo without a `restrict` clause is legal but **advisory-only**: it constrains the voice, not
the mechanics, and the spec says so loudly. Never write a hard-gate promise on soft-gate data.

## 6. Organ: `persona.mind` — the psychology (carried forward)

The existing eight-layer engine, renamed, with its 174 tests: tiered needs (Maslow), Plutchik
emotions with dyads, mood/PANAS, relationship, Big-Five modulation, willpower/composure/resolve
(with despair and learned helplessness), felt-perception (depletion amplification, anti-spiral
rule), the morality engine (disengagement model, tiers, plasticity), working memory, topic tree,
event memory, and the full AI-contract hardening. None of it changes conceptually; it becomes
`persona.mind`.

**v1 additions to the mind:**

1. **`combatStance()`** — derives four scores from existing state; no new state:
   - *fight* ← lash-out urge, anger (felt), morality tier (hostility/violence raise it), esteem threat
   - *flee* ← fear (felt), withdraw urge, missing-HP fraction, safety need
   - *yield* ← despair, hopelessness, low fight + low flee
   - *freeze* ← surprise spikes, shutdown-flavored breaks
   **Break overrides (deterministic):** panic→flee, breakdown→yield, outburst→fight(berserk),
   shutdown→freeze, steeled→hold + resolve bonus. Constants set in S3, tuned at the demo-gate.
2. **Relationship map.** `relationships` becomes keyed by entity id (`"player"`,
   `"persona:traveler"`), default key preserving all current behavior and tests. Stimuli carry
   an `actorId` so consequences attach to the right party. (Required for persona-vs-persona.)
   Each entry reuses the **anchor pattern from the morality engine**: live values drift slowly
   toward a per-entity anchor, and *major acts move the anchor itself* (harmed, protected,
   betrayal-class events). Casual acquaintances fade to factory-neutral; the merchant you beat
   has a moved anchor and never returns to neutral — P6 preserved. Entries carry `lastSeen`;
   **only factory-neutral-anchor entries are eviction-eligible.** We forget only what was
   forgettable.
3. **`advanceTime(hours)`** — wall-clock catch-up: applies drift-only ticks (needs, mood, moral
   regression; no turn increment, no willpower load). Fixes "restored after three days,
   identical hunger."
4. **Wound whispering.** The state brief gains body lines in the same never-numbers discipline:
   *unhurt / bruised / bleeding / badly wounded / at death's door*.
5. **Key-event ledger.** A capped episodic memory (default 12 entries) of high-importance
   moments, engine-flagged from deterministic events (composure breaks, violence given or
   received, secret reveals, yields, first blood; hosts may flag more) with engine-templated
   one-line entries — no AI authoring. Rendered into the brief as "THINGS YOU WILL NOT FORGET."
   Fills the tier between working memory (turns) and the topic tree (themes): the tree remembers
   *what you talked about*; the ledger remembers *what happened to you*. Oldest low-importance
   entries yield first when the cap is hit; importance-5 entries are never evicted.

## 7. Organ: `persona.body` — d20 stat block

```jsonc
"body": {
  "abilities": { "str": 11, "dex": 12, "con": 13, "int": 12, "wis": 15, "cha": 9 },
  "hp": { "current": 22, "max": 22, "temp": 0 },
  "ac": 12,
  "speed": 30,
  "proficiency": 2,
  "saves": ["wis", "con"],
  "skills": { "insight": 4, "athletics": 2 },
  "conditions": [],                        // e.g. "frightened", "poisoned", "downed"
  "resources": { "stamina": { "current": 3, "max": 3 } }
}
```

Modifiers are computed (`floor((score−10)/2)`), never stored. API: `applyDamage(n, type, actorId)`,
`heal(n)`, `addCondition(c)`, `hpFraction()`. At 0 HP the default state is **downed** (not dead);
death is a host decision because games disagree violently about it (open question Q4).

**The mind-body bridge** (the differentiator — both directions, all deterministic):

| Direction | Rule |
|---|---|
| body→mind | Damage fires the existing `harmed` stimulus with `actorId` (fear, anger, trust collapse, moral corrosion) and raises the **pain** need proportional to damage/maxHP. |
| body→mind | HP < 25% floors the **safety** need at urgent; conditions map to state (frightened → fear floor 60; poisoned → pain + fatigue). |
| mind→action | `combatStance()` + break overrides select behavior (§6, §9). |
| mind→action | **Mercy/cruelty gating:** moralState ≥ +40 will not attack downed or yielding targets; ≤ −80 may deliver killing blows unprompted. Engine-owned, from the morality tiers we already have. |
| mind→body | *steeled* grants a temporary save bonus; deep despair applies a fight-score penalty. |

## 8. Organ: `persona.repertoire` — what they can do

Actions and spells as validated data. The AI can never invent one (I7).

```jsonc
"repertoire": [
  { "id": "staff_strike", "name": "Caretaker's staff", "kind": "attack",
    "targeting": "single", "toHit": "str", "damage": "1d6+STR",
    "tags": ["aggressive"], "useWhen": "cornered, or the chapel is threatened" },

  { "id": "bar_door", "name": "Bar the door", "kind": "utility", "targeting": "none",
    "effects": [{ "type": "environment", "flag": "door_barred" }],
    "tags": ["defensive", "escape"], "useWhen": "danger outside; buying time" },

  // a caster, for contrast (the traveler):
  { "id": "firebolt", "kind": "spell", "targeting": "single", "toHit": "int",
    "damage": "1d10+INT", "cost": { "resource": "mana", "amount": 1 },
    "tags": ["aggressive"], "narration": "a lash of sparks" },
  { "id": "shield", "kind": "spell", "targeting": "self",
    "effects": [{ "type": "ac_bonus", "amount": 5, "duration": "round" }],
    "cost": { "resource": "mana", "amount": 1 }, "tags": ["defensive"] }
]
```

`tags` are the hinge between psychology and tactics: stance scores select among tags
(fight→aggressive, flee→escape/defensive, yield→none + the yield event, freeze→nothing).
`useWhen` is a plain-language hint consumed by the optional suggest-only channel and by
documentation — never by the deterministic selector.

**Deterministic intent selection** (`persona.chooseIntent(context)`): filter repertoire by
usability (resources, cooldowns, valid targets) → score by stance-tag alignment (+ situational
bonuses: low HP favors defensive; target yielding invokes the mercy gate) → pick top, rng among
near-ties. Fully testable with seeded rng, zero AI.

**The suggest-only channel** (the one sanctioned agency extension, OFF by default): the turn
call may include `"suggests": "<repertoire id>"`; the engine treats it as one candidate vote,
validated against the whitelist, never auto-applied. Config `aiSuggests: false`.

---

## 9. The intent pipeline — acting while talking, and fighting

One input surface, no modes. Three turn shapes:

**A. Pure speech** (today's flow, unchanged): classify `{tone, reply}`, apply, roll events. One call.

**B. Action-in-dialogue** (two-call turn):
1. Deterministic fast-path parses explicit inputs ("give bread", "attack") — no AI.
2. Else the turn call classifies `{tone, intent?, reply}` — `intent` from the **host-registered
   player-action vocabulary** (give/draw_weapon/sheathe/attack/steal/leave + host extensions).
3. If an intent is present, **the reply is withheld** (it would confirm an unverified outcome).
4. Host passes the attempt to the Judge → single verdict → world effects + stimuli applied.
5. **Voice call #2 with outcome-as-fact**: "FACT: they handed you bread" / "FACT: they mimed
   handing you food but held nothing." The reply reacts to what actually happened.
   Speech stays one call; action turns cost two. Priced correctly.

**Optional single-pass speculative mode** (`actionTurnMode: "speculative"`; default `"two-call"`):
the turn call returns the intent *plus* conditional replies (`replyIfSuccess` / `replyIfFailure`);
the engine resolves locally and serves the winning branch — one round trip instead of two, and
cheaper in tokens than two calls. The engine still owns the verdict (P1 intact). The honest cost
is fidelity: branch replies are written before the outcome's specifics exist (crit vs. graze, the
facts array) and before the outcome's stimuli have moved the mind — a reply written by a woman
who hasn't been shoved yet reads differently from one written after. Hosts choose their point on
the latency/fidelity curve.

**C. Combat round** (no player text required):
`persona.act(context)` → `combatStance()` → `chooseIntent()` → declared attempt → Judge →
verdict → stimuli to every touched mind → optional **bark**.

**Barks**: one short in-character line, budgeted — by default only on significant events
(first blood, break, yield, kill, flee), never every swing. Config `barkPolicy`. Silence is
free and often better.

## 10. The resolver contract — "the Judge"

```ts
resolve(attempt: {
  actor: PersonaRef, action: RepertoireEntry | PlayerAction,
  targets: PersonaRef[], context: HostContext
}) → verdict: {
  success: boolean, rolls: {...}, damage?: number, effects: Effect[],
  facts: string[]        // narration-ready truths for voice calls
}
```

- Exactly one Judge per encounter; every attempt from every side flows through it (D4).
- Reads all touched sheets *as inputs*; defense is a number, never a counter-verdict.
- Ships: **default d20 Judge** — d20 + modifier vs. AC/DC, nat-20 crits, saves, advantage/
  disadvantage, an optional DEX-based initiative helper, cost and cooldown application, and
  emission of the stimuli the minds already understand (`harmed`, `threatened`, `protected`…).
- Quarantine (I6): separate module; never imports mind internals; returns effects, host applies.
- Fully replaceable: hand the host loop any function honoring the signature and the default
  Judge is dead code.

## 11. The `.persona` file format

```jsonc
{
  "format": "persona/1",
  "meta": { "name": "Maren", "author": "...", "version": "1.0", "license": "..." },
  "sheet": { ... }, "body": { ... }, "repertoire": [ ... ],
  "mind": { "personality": {...}, "moralCharacter": 10, "config": {...},
            "state": null }   // null = template (at rest); object = snapshot (mid-life)
}
```

Two forms, one schema: a **template** is a character at rest (no runtime state); a **snapshot**
is a serialized life. `Persona.from(json, { transport, rng })` loads either; I3 guarantees the
round trip. The Judge is *not* in the file — it belongs to the room, not the person (D4).

## 12. Migration (noted, per D8)

`npc_mind.js` becomes the mind organ behind a `Persona` facade; the 174 existing tests carry
with namespace renames; the harness re-plumbs in S6; `tone_calibration.js` gains intent-
classification items. No behavioral rewrites of shipped psychology. Detailed plan deferred to S1.

## 13. Demo-gate: The Broken Chapel

Maren (full bible) + the traveler (hedge-mage; wants shelter, and the strongbox) + optionally
the gaunt as a feral mind (fear and hunger only — a stress test of the config range). The
medieval harness gains: a second persona, combat UI (initiative strip, HP, stance indicator),
and an item economy of five objects. **Gate criteria:** a developer playing five minutes can
(a) talk someone out of a fight, (b) talk someone into one, (c) break someone and watch it
*stay broken next session*, and (d) export the `.persona` and reload the same person elsewhere.
If that isn't compelling, we stop and ask why before building further.

## 14. Slice plan (tests-first, per house rules)

| Slice | Contents | Proves |
|---|---|---|
| S1 | Schema + `Persona` facade + `.persona` load/save/validate | I3, file format |
| S2 | Body + mind-body bridge + relationship map + advanceTime | §7 bridge, multi-party |
| S3 | Repertoire + `combatStance()` + deterministic `chooseIntent()` | P5 with zero AI |
| S4 | Default Judge + headless two-persona combat loop | D4, D5, I6 |
| S5 | Action-in-dialogue (fast-path, `{tone,intent,reply}`, two-call turns) | §9B, I7 |
| S6 | Broken Chapel demo in the harness | the gate |
| S7 | Barks, revoice polish, calibration v2 (intent items) | voice quality |

## 15. Open questions — rule on these, then we build

1. **Disclosure default**: `hybrid` (leak-proof, less foreshadowing) vs `persona` (today's
   Maren, richer, trusts the model)? My rec: **hybrid**, with Maren's demo config set to
   `persona` until Sortie 5 data says otherwise.
2. **Player character**: is the player a Persona too (sheet + body, no mind organ), so the
   Judge reads both sides symmetrically? My rec: **yes** — one entity model for everything.
3. **Suggest-only channel in v1** or deferred to v1.1? My rec: **defer**; deterministic
   selection first, prove the baseline.
4. **Death default**: downed-at-0 with death as a host call (my rec), or the default Judge
   implements dying/death-saves out of the box?
5. **Bark budget default**: significant-events-only (my rec) vs every-round barks?
6. **Project naming check**: `Persona` as the type/format is clean; as a *product name* it
   collides with a famous game series. Ship the format as "persona/1" regardless and pick the
   product name later? My rec: yes, decouple.
7. **License** for the spec + reference implementation (MIT?): founder's call.
8. **Relationship map scope**: full per-entity relationships in v1 (my rec — the Chapel needs
   persona-vs-persona) vs single-interlocutor plus a demo hack?
9. **Speculative action turns** (review-sourced): ship in v1 as the config described in §9, or
   defer to v1.1? My rec: **v1** — it's the same classifier call with two extra fields.
10. **Key-event ledger cap** (review-sourced): default 12 entries — founder taste call, cheap
    to change. Confirm or adjust.

---

*One judge per world. One mind per mask. Nothing forgets.*
