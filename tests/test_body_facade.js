const fs = require("fs");
const path = require("path");
const { Persona } = require("../src/persona.js");
const { check, throws, summary } = require("./_harness.js");

const template = () => JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "fixtures", "valid", "maren.pfile"), "utf8"));

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (typeof a !== "object") return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

/* ---- pf1: body organ exposed as a Body; capabilities ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-b", seed: 1 });
  check("pf1 body is a live Body", p.body && typeof p.body.applyDamage === "function");
  check("pf1 fresh persona fully capable", p.capabilities().mayAct && p.capabilities().mayAttack);
  check("pf1 modifiers computed (WIS 15 -> +2)", p.body.modifier("WIS") === 2);
}

/* ---- pf2: facade damage flows through the bridge to the mind ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-b", seed: 1 });
  const painBefore = p.mind.needs.pain;
  const diff = p.applyDamage(5, "slashing", "traveler");   // Maren has 22 HP
  check("pf2 body hp reduced", p.body.hp.current === 17, JSON.stringify(p.body.hp));
  check("pf2 mind felt it (pain up)", p.mind.needs.pain > painBefore);
  check("pf2 attacker relationship worsened", p.mind.relationshipFor("traveler").trust < 30);
  check("pf2 diff returned", diff.kind === "damage" && diff.hpAfter === 17);
}

/* ---- pf3: I6 at the facade — the committed diff is single-use ---- */
{
  const { applyDiff } = require("../src/bridge.js");
  const p = Persona.from(template(), { instanceId: "inst-b", seed: 1 });
  const diff = p.applyDamage(2, "x", "traveler");
  throws("pf3 re-deriving the facade's diff is refused (I6)", () => applyDiff(p.mind, diff));
}

/* ---- pf4: downing blow -> downed capability + ledger, survives round-trip ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-b", seed: 1 });
  p.applyDamage(100, "fire", "gaunt");    // Maren has 22 HP
  check("pf4 downed after lethal-looking blow (R4: downed, not dead)",
    p.body.hasCondition("downed") && !p.body.hasCondition("dead"));
  const cap = p.capabilities();
  check("pf4 downed: mayAct false, maySpeak true", cap.mayAct === false && cap.maySpeak === true);

  const reloaded = Persona.from(p.toJSON());
  check("pf4 body hp/conditions round-trip", reloaded.body.hp.current === 0 && reloaded.body.hasCondition("downed"));
  check("pf4 ledger round-trips through mind.state", reloaded.mind.ledger.some(e => e.kind === "downed"));
  check("pf4 mind pain round-trips", reloaded.mind.needs.pain === p.mind.needs.pain);
}

/* ---- pf5: body round-trip stays a fixpoint (incl. namespaced unknown body field) ---- */
{
  const doc = template();
  doc.body["org.npc.ext.armorName"] = "grey shawl";  // namespaced unknown in the body organ
  const p = Persona.from(doc, { instanceId: "inst-b", seed: 1 });
  const snap = p.toJSON();
  check("pf5 unknown body field preserved (I3)", snap.body["org.npc.ext.armorName"] === "grey shawl");
  const snap2 = Persona.from(snap).toJSON();
  check("pf5 populated body round-trip is a fixpoint", deepEqual(snap, snap2));
}

/* ---- pf6: no body organ -> actions refuse, capabilities default open ---- */
{
  const doc = template();
  delete doc.body;
  doc.repertoire = doc.repertoire.filter(e => !e.cost);  // costs must name a body resource
  const p = Persona.from(doc, { instanceId: "inst-nobody", seed: 1 });
  check("pf6 no body -> null", p.body === null);
  check("pf6 no body -> capabilities default all-true", p.capabilities().mayAct === true);
  throws("pf6 applyDamage without a body throws", () => p.applyDamage(1, "x", "y"));
}

summary();
