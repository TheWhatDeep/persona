const { Mind } = require("../src/mind.js");
const { Body } = require("../src/body.js");
const { deriveStimuli, applyDiff } = require("../src/bridge.js");
const { check, throws, summary } = require("./_harness.js");

const mock = () => async (s) => s.includes("HIERARCHICAL TOPIC TREE")
  ? JSON.stringify({ topics: [] }) : JSON.stringify({ tone: "neutral", reply: "Mm." });
const mk = () => new Mind({ transport: mock() });

/* ---- bd1: deriveStimuli is pure ---- */
{
  const body = new Body({ hp: { current: 10, max: 10, temp: 0 } });
  const diff = body.applyDamage(3, "slashing", "gaunt");
  const ops1 = deriveStimuli(diff);
  const ops2 = deriveStimuli(diff);
  check("bd1 harmed stimulus derived + attributed", ops1.some(o => o.type === "stimulus" && o.name === "harmed" && o.actorId === "gaunt"));
  check("bd1 violence_received ledger op derived", ops1.some(o => o.type === "ledger" && o.kind === "violence_received"));
  check("bd1 deriveStimuli pure (stable output)", JSON.stringify(ops1) === JSON.stringify(ops2));
  check("bd1 deriveStimuli does not stamp the diff", !diff.__derived);
}

/* ---- bd2: applyDiff moves the mind (pain proportional, attacker-attributed) ---- */
{
  const m = mk();
  const body = new Body({ hp: { current: 20, max: 20, temp: 0 } });
  const diff = body.applyDamage(10, "fire", "gaunt");   // 50% of max
  applyDiff(m, diff);
  check("bd2 pain rose proportionally", m.needs.pain > 0, m.needs.pain);
  check("bd2 fear rose", m.emotions.fear > 10, m.emotions.fear);
  check("bd2 attacker's relationship worsened", m.relationshipFor("gaunt").trust < 30, m.relationshipFor("gaunt").trust);
  check("bd2 safety not floored above 25% HP", m.needs.safety < 60, m.needs.safety);
  check("bd2 ledger recorded the violence", m.ledger.some(e => e.kind === "violence_received" && e.actorId === "gaunt"));
}

/* ---- bd2b: a downing blow floors safety + logs downed ---- */
{
  const m = mk();
  const body = new Body({ hp: { current: 8, max: 8, temp: 0 } });
  const diff = body.applyDamage(8, "fire", "gaunt");    // to 0 -> downed, <25%
  applyDiff(m, diff);
  check("bd2b safety floored at low HP", m.needs.safety >= 60, m.needs.safety);
  check("bd2b downed logged to ledger", m.ledger.some(e => e.kind === "downed"));
  check("bd2b body is downed", body.hasCondition("downed"));
}

/* ---- bd3: I6 — a diff drives a mind EXACTLY ONCE ---- */
{
  const m = mk();
  const body = new Body({ hp: { current: 10, max: 10 } });
  const diff = body.applyDamage(2, "x", "p");
  applyDiff(m, diff);
  throws("bd3 second derivation from the same diff is refused", () => applyDiff(m, diff),
    (e) => /exactly once/.test(e.message));
}

/* ---- bd4: condition → state mappings (§11) ---- */
{
  const mf = mk();
  applyDiff(mf, new Body({ hp: { current: 5, max: 5 } }).addCondition("frightened", "gaunt"));
  check("bd4 frightened floors fear at 60", mf.emotions.fear >= 60, mf.emotions.fear);

  const mp = mk();
  const painBefore = mp.needs.pain, fatBefore = mp.needs.fatigue;
  applyDiff(mp, new Body({ hp: { current: 5, max: 5 } }).addCondition("poisoned"));
  check("bd4 poisoned bumps pain + fatigue", mp.needs.pain > painBefore && mp.needs.fatigue > fatBefore);
}

/* ---- bd5: heal derives a protective stimulus ---- */
{
  const m = mk();
  const body = new Body({ hp: { current: 2, max: 10 } });
  applyDiff(m, body.heal(5, "cleric"));
  check("bd5 healer's relationship improved", m.relationshipFor("cleric").trust > 30, m.relationshipFor("cleric").trust);
}

summary();
