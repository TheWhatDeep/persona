const { Mind } = require("../src/mind.js");
const { check, summary } = require("./_harness.js");

const mock = () => async (s) => s.includes("HIERARCHICAL TOPIC TREE")
  ? JSON.stringify({ topics: [] }) : JSON.stringify({ tone: "neutral", reply: "Mm." });
const mk = () => new Mind({ transport: mock() });

/* ---- cs1: composed, nothing pressing -> hold ---- */
{
  const m = mk();
  check("cs1 fresh mind holds", m.combatStance().stance === "hold", JSON.stringify(m.combatStance()));
}

/* ---- cs2: anger + violence tier -> fight ---- */
{
  const m = mk();
  m.emotions.anger = 90; m.moralState = -85;   // violence tier
  check("cs2 anger/violence -> fight", m.combatStance().stance === "fight", JSON.stringify(m.combatStance().scores));
}

/* ---- cs3: fear + missing HP -> flee ---- */
{
  const m = mk();
  m.emotions.fear = 90;
  const s = m.combatStance({ missingHpFraction: 0.8 });
  check("cs3 fear + low HP -> flee", s.stance === "flee", JSON.stringify(s.scores));
}

/* ---- cs4: despair/hopelessness -> yield ---- */
{
  const m = mk();
  m.hopelessness = 95; m.emotions.sadness = 85; m.needs.purpose = 95;
  m.emotions.fear = 0; m.emotions.anger = 0; m.emotions.surprise = 0;
  check("cs4 deep despair -> yield", m.combatStance().stance === "yield", JSON.stringify(m.combatStance().scores));
}

/* ---- cs5: surprise -> freeze ---- */
{
  const m = mk();
  m.emotions.surprise = 95;
  m.emotions.anger = 0; m.emotions.fear = 0; m.emotions.sadness = 0;
  m.hopelessness = 0; m.needs.purpose = 0;
  check("cs5 surprise -> freeze", m.combatStance().stance === "freeze", JSON.stringify(m.combatStance().scores));
}

/* ---- cs6: break overrides, flavored by dominant emotion ---- */
{
  const outburst = mk(); outburst._broken = true; outburst.emotions.anger = 80;
  check("cs6 broken + anger -> fight (outburst)", outburst.combatStance().stance === "fight");
  const panic = mk(); panic._broken = true; panic.emotions.anger = 0; panic.emotions.fear = 80;
  check("cs6 broken + fear -> flee (panic)", panic.combatStance().stance === "flee");
  const breakdown = mk(); breakdown._broken = true; breakdown.emotions.anger = 0; breakdown.emotions.fear = 0; breakdown.emotions.sadness = 80;
  check("cs6 broken + sadness -> yield (breakdown)", breakdown.combatStance().stance === "yield");
  const shutdown = mk(); shutdown._broken = true;
  shutdown.emotions.anger = 0; shutdown.emotions.fear = 0; shutdown.emotions.sadness = 0;
  check("cs6 broken, no dominant negative -> freeze (shutdown)", shutdown.combatStance().stance === "freeze",
    JSON.stringify(shutdown.combatStance()));
  check("cs6 override reported", shutdown.combatStance().override === "freeze");
}

/* ---- cs7: deep despair penalizes fight ---- */
{
  const angry = mk(); angry.emotions.anger = 90;
  const despairing = mk(); despairing.emotions.anger = 90;
  despairing.hopelessness = 95; despairing.needs.purpose = 95; despairing.emotions.sadness = 80;
  check("cs7 despair halves the fight score",
    despairing.combatStance().scores.fight < angry.combatStance().scores.fight,
    despairing.combatStance().scores.fight + " vs " + angry.combatStance().scores.fight);
}

/* ---- cs8: pure state, zero AI — deterministic ---- */
{
  const a = mk(); a.emotions.anger = 70; a.moralState = -60;
  const b = mk(); b.emotions.anger = 70; b.moralState = -60;
  check("cs8 identical state -> identical stance", JSON.stringify(a.combatStance()) === JSON.stringify(b.combatStance()));
}

summary();
