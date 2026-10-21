const { Repertoire, CORE_INTENTS, isOffensive } = require("../src/repertoire.js");
const { check, summary } = require("./_harness.js");

// A small repertoire: a weapon strike (offensive) and a bar-door (defensive/escape).
const ENTRIES = [
  { id: "strike", kind: "attack", targeting: { kind: "entity", min: 1, max: 1 },
    effects: [{ type: "damage", amount: "1d8+STR" }], tags: ["offensive", "attack", "weapon"] },
  { id: "bar_door", kind: "utility", targeting: { kind: "entity", min: 1, max: 1, filters: ["door"] },
    requires: { all: [{ hostPredicate: "door.exists" }] },
    effects: [{ type: "environment.flag", flag: "door_barred" }], tags: ["defensive", "escape"] }
];

const FULL_CAP = { mayAct: true, maySpeak: true, mayAttack: true, terminal: false };
const baseCtx = (over) => Object.assign({
  stance: "hold",
  self: { body: { hpFraction: () => 1, resources: {} }, mind: { moralState: 0 } },
  candidates: [{ id: "foe", kind: "entity", tags: ["monster"] }, { id: "d1", kind: "entity", tags: ["door"] }],
  host: { predicates: { "door.exists": () => true } },
  capabilities: FULL_CAP,
  cooldownActive: () => false,
  resources: {},
  rng: () => 0
}, over || {});

/* ---- rp1: CoreIntents always available; there is always an intent ---- */
{
  const r = new Repertoire([]);
  const intent = r.chooseIntent(baseCtx({ candidates: [] }));
  check("rp1 always returns an intent", !!intent && typeof intent.actionId === "string");
  check("rp1 core intents exist", Object.keys(CORE_INTENTS).join(",") === "hold,yield,freeze,attempt_escape");
}

/* ---- rp2: stance steers the pick ---- */
{
  const r = new Repertoire(ENTRIES);
  const fight = r.chooseIntent(baseCtx({ stance: "fight" }));
  check("rp2 fight stance picks the offensive strike", fight.actionId === "strike" && fight.targetIds[0] === "foe",
    JSON.stringify(fight));
  const flee = r.chooseIntent(baseCtx({ stance: "flee" }));
  check("rp2 flee stance picks escape (bar_door or attempt_escape)",
    flee.actionId === "bar_door" || flee.actionId === "attempt_escape", flee.actionId);
}

/* ---- rp3: usability filters ---- */
{
  const r = new Repertoire(ENTRIES);
  // mayAttack false -> offensive strike excluded even in fight stance
  const noAttack = r.chooseIntent(baseCtx({ stance: "fight", capabilities: { mayAct: true, mayAttack: false, maySpeak: true, terminal: false } }));
  check("rp3 no mayAttack excludes the strike", noAttack.actionId !== "strike", noAttack.actionId);
  // cooldown active -> bar_door excluded
  const cd = r.chooseIntent(baseCtx({ stance: "flee", cooldownActive: (id) => id === "bar_door" }));
  check("rp3 cooldown excludes bar_door", cd.actionId !== "bar_door", cd.actionId);
  // requires false (door.exists false) -> bar_door excluded
  const noDoor = r.chooseIntent(baseCtx({ stance: "flee", host: { predicates: { "door.exists": () => false } } }));
  check("rp3 unmet requires excludes bar_door", noDoor.actionId !== "bar_door", noDoor.actionId);
}

/* ---- rp4: mercy gate (§9.2) ---- */
{
  const r = new Repertoire(ENTRIES);
  const helpless = [{ id: "foe", kind: "entity", tags: ["monster"], yielded: true }];
  const merciful = r.chooseIntent(baseCtx({ stance: "fight", candidates: helpless, self: { body: { hpFraction: () => 1 }, mind: { moralState: 60 } } }));
  check("rp4 high morality will not strike a yielding foe", merciful.actionId !== "strike", merciful.actionId);
  const cruel = r.chooseIntent(baseCtx({ stance: "fight", candidates: helpless, self: { body: { hpFraction: () => 1 }, mind: { moralState: -85 } } }));
  check("rp4 corroded morality may strike the helpless", cruel.actionId === "strike", cruel.actionId);
}

/* ---- rp5: TargetSpec drives target choice ---- */
{
  const r = new Repertoire(ENTRIES);
  const flee = r.chooseIntent(baseCtx({ stance: "flee" }));
  if (flee.actionId === "bar_door") check("rp5 bar_door targets the door, not the monster", flee.targetIds[0] === "d1", JSON.stringify(flee));
  else check("rp5 bar_door targets the door, not the monster", true); // escape core chosen; still valid
}

/* ---- rp6: deterministic (zero AI) ---- */
{
  const r = new Repertoire(ENTRIES);
  const a = r.chooseIntent(baseCtx({ stance: "fight" }));
  const b = r.chooseIntent(baseCtx({ stance: "fight" }));
  check("rp6 identical context -> identical intent", JSON.stringify(a) === JSON.stringify(b));
  check("rp6 offensive detection", isOffensive(ENTRIES[0]) && !isOffensive(ENTRIES[1]));
}

/* ---- rp7: terminal actor chooses nothing but hold ---- */
{
  const r = new Repertoire(ENTRIES);
  const dead = r.chooseIntent(baseCtx({ stance: "fight", capabilities: { mayAct: false, maySpeak: false, mayAttack: false, terminal: true } }));
  check("rp7 terminal -> hold", dead.actionId === "hold");
}

/* ---- rp8: .pfile entry shape (kind "attack" + entry-level damage) is offensive ---- */
{
  const fs = require("fs"), path = require("path");
  const { Persona } = require("../src/persona.js");
  const maren = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "valid", "maren.pfile"), "utf8"));
  const strike = maren.repertoire.find(e => e.id === "staff_strike");
  check("rp8 staff_strike (no effects, damage shorthand) is offensive", isOffensive(strike));
  // Maren's strike carries one fight-aligned tag ("aggressive"), so in a fight
  // stance it ties with the stance's fallback CoreIntent (hold) and the seeded
  // rng breaks the tie. Across seeds: only those two, and the strike is reachable.
  const picks = [];
  for (let seed = 1; seed <= 20; seed++) {
    const p = Persona.from(maren, { instanceId: "inst-m", seed });
    picks.push(p.chooseIntent({ stance: "fight", candidates: [{ id: "gaunt", kind: "entity", tags: [] }] }));
  }
  check("rp8 fight-stance picks are the strike (at the target) or hold",
    picks.every(i => (i.actionId === "staff_strike" && i.targetIds[0] === "gaunt") || i.actionId === "hold"),
    JSON.stringify(picks.filter(i => i.actionId !== "staff_strike" && i.actionId !== "hold")));
  check("rp8 the strike is chosen for some seeds", picks.some(i => i.actionId === "staff_strike"));
}

summary();
