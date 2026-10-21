const { commitAtomically, renderFacts } = require("../src/commit.js");
const { Body } = require("../src/body.js");
const { check, summary } = require("./_harness.js");

function world(bodies) {
  const flags = {};
  return {
    flags,
    bodyOf: (id) => bodies[id],
    setFlag: (f, v) => { flags[f] = v; },
    spendResource: (aid, res, delta) => { const r = bodies[aid].resources[res]; if (r) r.current += delta; },
    setCooldown: () => {}
  };
}

/* ---- cm1: a resolved damage verdict mutates the body once, returns a diff ---- */
{
  const bodies = { b: new Body({ hp: { current: 10, max: 10 } }) };
  const verdict = { status: "resolved", costs: [], outcomes: [
    { targetId: "b", result: "success", rolls: [], effects: [{ type: "damage", amount: 4, damageType: "slashing", actorId: "a" }] }
  ] };
  const { diffs } = commitAtomically(verdict, world(bodies));
  check("cm1 body hp reduced", bodies.b.hp.current === 6, bodies.b.hp.current);
  check("cm1 diff returned, tagged with target", diffs.length === 1 && diffs[0].targetId === "b" && diffs[0].kind === "damage");
  check("cm1 diff carries attacker for the bridge", diffs[0].actorId === "a");
}

/* ---- cm2: invalid/cancelled verdicts commit nothing ---- */
{
  const bodies = { b: new Body({ hp: { current: 10, max: 10 } }) };
  const { diffs } = commitAtomically({ status: "invalid", costs: [], outcomes: [] }, world(bodies));
  check("cm2 no diffs on invalid", diffs.length === 0 && bodies.b.hp.current === 10);
}

/* ---- cm3: downing blow, and facts rendered from the real diff ---- */
{
  const bodies = { b: new Body({ hp: { current: 3, max: 8 } }) };
  const verdict = { status: "resolved", costs: [], outcomes: [
    { targetId: "b", result: "critical", rolls: [], effects: [{ type: "damage", amount: 9, actorId: "a" }] }
  ] };
  const { diffs } = commitAtomically(verdict, world(bodies));
  check("cm3 floored at 0 + downed", bodies.b.hp.current === 0 && bodies.b.hasCondition("downed"));
  const facts = renderFacts(diffs);
  check("cm3 fact mentions the hit and the down", /a hits b for 3/.test(facts[0]) && /goes down/.test(facts[0]), JSON.stringify(facts));
}

/* ---- cm4: environment.flag effect (no body, no mind) ---- */
{
  const w = world({});
  const { diffs } = commitAtomically({ status: "resolved", costs: [], outcomes: [
    { targetId: null, result: "success", effects: [{ type: "environment.flag", flag: "door_barred", value: true }] }
  ] }, w);
  check("cm4 flag set in world", w.flags.door_barred === true);
  check("cm4 world diff carries no mind target", diffs[0].kind === "world" && diffs[0].targetId === null);
}

/* ---- cm5: costs (resource spend) applied ---- */
{
  const bodies = { a: new Body({ hp: { current: 10, max: 10 }, resources: { ki: { current: 3, max: 3 } } }) };
  commitAtomically({ status: "resolved", costs: [{ type: "resource", resource: "ki", delta: -1, actorId: "a" }], outcomes: [] }, world(bodies));
  check("cm5 resource spent", bodies.a.resources.ki.current === 2);
}

/* ---- cm6: a miss commits nothing and renders no fact ---- */
{
  const bodies = { b: new Body({ hp: { current: 10, max: 10 } }) };
  const { diffs } = commitAtomically({ status: "resolved", costs: [], outcomes: [
    { targetId: "b", result: "failure", rolls: [], effects: [] }
  ] }, world(bodies));
  check("cm6 no diff, no fact for a miss", diffs.length === 0 && renderFacts(diffs).length === 0 && bodies.b.hp.current === 10);
}

summary();
