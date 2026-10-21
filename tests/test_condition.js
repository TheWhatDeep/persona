const { evalCondition, targetsSatisfy, LEAF_KEYS } = require("../src/condition.js");
const { validateConditionExpr, validateTargetSpec } = require("../src/validate.js");
const { Findings, CODES } = require("../src/errors.js");
const { check, summary } = require("./_harness.js");

const codes = (f) => f.errors.map(e => e.code);

/* ---- ce1: evaluation, all/any nesting ---- */
{
  const ctx = {
    attempt: { actionId: "accept", targetIds: ["k1"] },
    targets: [{ id: "k1", tags: ["key", "iron"] }],
    self: { body: { hasCondition: (c) => c === "frightened", resources: { lamp_oil: { current: 2, max: 3 } } } },
    host: { predicates: { "door.exists": () => true, "door.locked": () => false }, flags: { door_barred: true } }
  };
  check("ce1 actionIn true", evalCondition({ actionIn: ["accept", "pick_up"] }, ctx));
  check("ce1 targetHasAnyTag true", evalCondition({ targetHasAnyTag: ["key"] }, ctx));
  check("ce1 targetHasAllTags true", evalCondition({ targetHasAllTags: ["key", "iron"] }, ctx));
  check("ce1 targetHasAllTags false (missing tag)", !evalCondition({ targetHasAllTags: ["key", "gold"] }, ctx));
  check("ce1 hostPredicate true", evalCondition({ hostPredicate: "door.exists" }, ctx));
  check("ce1 missing hostPredicate fails closed", !evalCondition({ hostPredicate: "no.such" }, ctx));
  check("ce1 actorHasCondition true", evalCondition({ actorHasCondition: "frightened" }, ctx));
  check("ce1 all (taboo shape) true", evalCondition({ all: [{ actionIn: ["accept"] }, { targetHasAnyTag: ["key"] }] }, ctx));
  check("ce1 any true", evalCondition({ any: [{ actionIn: ["nope"] }, { targetHasAnyTag: ["key"] }] }, ctx));
  check("ce1 empty expr passes", evalCondition(null, ctx));
  check("ce1 unknown leaf fails closed", !evalCondition({ mysteryPredicate: 1 }, ctx));
}

/* ---- ce1b: the remaining .pfile leaves ---- */
{
  const ctx = {
    targets: [{ id: "g1", downed: true }, { id: "g2", conditions: ["prone"] }],
    self: { body: { hasCondition: () => false, resources: { lamp_oil: { current: 2, max: 3 } } } },
    host: { flags: { door_barred: true } }
  };
  check("ce1b targetHasCondition via candidate flag", evalCondition({ targetHasCondition: "downed" }, ctx));
  check("ce1b targetHasCondition via conditions list", evalCondition({ targetHasCondition: "prone" }, ctx));
  check("ce1b targetHasCondition false", !evalCondition({ targetHasCondition: "stunned" }, ctx));
  check("ce1b flagSet true", evalCondition({ flagSet: "door_barred" }, ctx));
  check("ce1b flagSet unset is false", !evalCondition({ flagSet: "torch_lit" }, ctx));
  check("ce1b resourceAtLeast met", evalCondition({ resourceAtLeast: { id: "lamp_oil", amount: 2 } }, ctx));
  check("ce1b resourceAtLeast unmet", !evalCondition({ resourceAtLeast: { id: "lamp_oil", amount: 3 } }, ctx));
  check("ce1b resourceAtLeast unknown resource fails closed", !evalCondition({ resourceAtLeast: { id: "gold", amount: 0 } }, ctx));
}

/* ---- ce2: structural validation (src/validate.js — one vocabulary) ---- */
{
  const ok = new Findings();
  validateConditionExpr({ all: [{ actionIn: ["a"] }, { hostPredicate: "p" }] }, ["x"], ok);
  check("ce2 valid expr has no errors", ok.ok, JSON.stringify(ok.errors));

  const bad = new Findings();
  validateConditionExpr({ actionIn: "not-an-array" }, ["x"], bad);
  check("ce2 wrong leaf value type flagged", codes(bad).includes(CODES.CONDITION_EXPR_INVALID));

  const bad2 = new Findings();
  validateConditionExpr({ all: { not: "array" } }, ["x"], bad2);
  check("ce2 all must be array", codes(bad2).includes(CODES.CONDITION_EXPR_INVALID));

  const bad3 = new Findings();
  validateConditionExpr({ foo: 1, bar: 2 }, ["x"], bad3);
  check("ce2 unknown/ambiguous leaf flagged", codes(bad3).includes(CODES.CONDITION_EXPR_INVALID));

  // every leaf the validator admits is one the evaluator understands
  const admitted = LEAF_KEYS.filter(k => {
    const f = new Findings();
    const v = k === "resourceAtLeast" ? { id: "r", amount: 1 } : /Condition$/.test(k) ? "prone" :
      (k === "hostPredicate" || k === "flagSet") ? "p" : ["a"];
    validateConditionExpr({ [k]: v }, ["x"], f);
    return f.ok;
  });
  check("ce2 validator and evaluator share one leaf whitelist", admitted.length === LEAF_KEYS.length, admitted.join());
}

/* ---- ce3: TargetSpec satisfaction ---- */
{
  const candidates = [{ id: "d1", kind: "entity", tags: ["door"] }, { id: "m1", kind: "entity", tags: ["monster"] }];
  const doorSpec = { kind: "entity", min: 1, max: 1, filters: ["door"] };
  check("ce3 one matching door satisfies", targetsSatisfy(doorSpec, ["d1"], candidates));
  check("ce3 wrong-filter target fails", !targetsSatisfy(doorSpec, ["m1"], candidates));
  check("ce3 too many targets fails", !targetsSatisfy(doorSpec, ["d1", "m1"], candidates));
  check("ce3 zero targets fails min", !targetsSatisfy(doorSpec, [], candidates));
  check("ce3 self spec needs no target", targetsSatisfy({ kind: "self", min: 0, max: 0 }, [], candidates));
  check("ce3 unknown target id fails", !targetsSatisfy(doorSpec, ["ghost"], candidates));
}

/* ---- ce4: TargetSpec structural validation ---- */
{
  const bad = new Findings();
  validateTargetSpec({ kind: "planet", min: 3, max: 1 }, ["t"], bad);
  check("ce4 bad kind flagged", codes(bad).includes(CODES.TARGET_SPEC_INVALID));
  check("ce4 min>max flagged", bad.errors.some(e => /exceeds/.test(e.message)));
  const ok = new Findings();
  validateTargetSpec({ kind: "entity", min: 1, max: 1, filters: ["door"] }, ["t"], ok);
  check("ce4 valid targetspec passes", ok.ok, JSON.stringify(ok.errors));
}

summary();
