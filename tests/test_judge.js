const { defaultJudge } = require("../src/judge.js");
const { Body } = require("../src/body.js");
const { Repertoire } = require("../src/repertoire.js");
const { check, summary } = require("./_harness.js");

const scriptRng = (vals) => { let i = 0; return () => (i < vals.length ? vals[i++] : 0); };
const STRIKE = { id: "strike", kind: "attack", targeting: { kind: "entity", min: 1, max: 1 },
  effects: [{ type: "damage", amount: "1d6+STR", damageType: "slashing" }], tags: ["offensive", "attack"] };

function actor(over) {
  return {
    body: new Body(Object.assign({ abilities: { STR: 16, DEX: 10, CON: 12, INT: 10, WIS: 10, CHA: 10 },
      hp: { current: 10, max: 10 }, ac: 12, proficiency: 2 }, over && over.body)),
    repertoire: new Repertoire(over && over.repertoire || [STRIKE])
  };
}
const attempt = (over) => Object.assign({ attemptId: "t1", actorId: "a",
  actionRef: { registry: "persona", actionId: "strike" }, targetIds: ["b"] }, over);

/* ---- j1: typed Verdict shape on a hit ---- */
{
  const ctx = { actors: { a: actor(), b: actor({ repertoire: [] }) }, rng: scriptRng([0.475, 0.5]) }; // raw 10, die 4
  const v = defaultJudge.resolve(attempt(), ctx);
  check("j1 status resolved", v.status === "resolved");
  check("j1 one outcome, success", v.outcomes.length === 1 && v.outcomes[0].result === "success", JSON.stringify(v.outcomes[0]));
  check("j1 attack roll recorded", v.outcomes[0].rolls[0].kind === "attack" && v.outcomes[0].rolls[0].raw === 10);
  check("j1 damage effect emitted (4 + STR mod 3 = 7)", v.outcomes[0].effects[0].type === "damage" && v.outcomes[0].effects[0].amount === 7,
    JSON.stringify(v.outcomes[0].effects));
  check("j1 damage attributed to attacker", v.outcomes[0].effects[0].actorId === "a");
}

/* ---- j2: nat-20 crit doubles the damage dice ---- */
{
  const ctx = { actors: { a: actor(), b: actor({ repertoire: [] }) }, rng: scriptRng([0.99, 0.0, 0.0]) }; // raw 20, 2 dice of 1
  const v = defaultJudge.resolve(attempt(), ctx);
  check("j2 critical result", v.outcomes[0].result === "critical");
  check("j2 crit rolled 2 dice (2 + STR 3 = 5)", v.outcomes[0].effects[0].amount === 5, JSON.stringify(v.outcomes[0].rolls));
  check("j2 crit flagged in roll record", v.outcomes[0].rolls[0].crit === true);
}

/* ---- j3: a miss produces no effect (engine never narrates what didn't happen) ---- */
{
  const ctx = { actors: { a: actor(), b: actor({ body: { ac: 25 }, repertoire: [] }) }, rng: scriptRng([0.0]) }; // raw 1 fumble
  const v = defaultJudge.resolve(attempt(), ctx);
  check("j3 failure result", v.outcomes[0].result === "failure");
  check("j3 no effects on a miss", v.outcomes[0].effects.length === 0);
}

/* ---- j4: invalid attempts ---- */
{
  const ctx = { actors: { a: actor(), b: actor({ repertoire: [] }) }, rng: scriptRng([0.5]) };
  check("j4 unknown action -> invalid", defaultJudge.resolve(attempt({ actionRef: { registry: "persona", actionId: "fireball" } }), ctx).status === "invalid");
  check("j4 unknown actor -> invalid", defaultJudge.resolve(attempt({ actorId: "ghost" }), ctx).status === "invalid");
  check("j4 TargetSpec unsatisfied -> invalid", defaultJudge.resolve(attempt({ targetIds: [] }), ctx).status === "invalid");
}

/* ---- j5: I1 — the Judge is handed NO mind and mutates nothing ---- */
{
  const a = actor(), b = actor({ repertoire: [] });
  const ctx = { actors: { a, b }, rng: scriptRng([0.475, 0.5]) };
  check("j5 ctx actors carry no mind", ctx.actors.a.mind === undefined && ctx.actors.b.mind === undefined);
  const hpBefore = b.body.hp.current;
  defaultJudge.resolve(attempt(), ctx);
  check("j5 resolve does not mutate the target body (commit does that)", b.body.hp.current === hpBefore);
  check("j5 resolver identity exposed", defaultJudge.id === "persona-core.d20" && !!defaultJudge.version);
}

/* ---- j6: .pfile entry shape — toHit ability + entry-level damage shorthand ---- */
{
  const STAFF = { id: "staff_strike", kind: "attack", targeting: { kind: "entity", min: 1, max: 1 },
    toHit: "dex", damage: "1d6+DEX", tags: ["aggressive"] };
  const a = actor({ repertoire: [STAFF], body: { abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 10, cha: 10 } } });
  const ctx = { actors: { a, b: actor({ repertoire: [] }) }, rng: scriptRng([0.475, 0.5]) }; // raw 10, die 4
  const v = defaultJudge.resolve(attempt({ actionRef: { registry: "persona", actionId: "staff_strike" } }), ctx);
  const o = v.outcomes[0];
  check("j6 toHit selects the attack ability (prof 2 + DEX 2 = 4, not STR -1)", o.rolls[0].modifier === 4, JSON.stringify(o.rolls[0]));
  check("j6 hit resolves (10 + 4 = 14 vs AC 12)", o.result === "success");
  check("j6 entry-level damage shorthand rolls (4 + DEX 2 = 6)", o.effects[0] && o.effects[0].type === "damage" && o.effects[0].amount === 6,
    JSON.stringify(o.effects));
}

summary();
