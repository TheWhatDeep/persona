const { NPCMind } = require("../legacy/npc_mind.js");
const { check, throws, summary } = require("./_harness.js");

const mock = () => async (system) =>
  system.includes("HIERARCHICAL TOPIC TREE")
    ? JSON.stringify({ topics: [] })
    : JSON.stringify({ tone: "neutral", reply: "Mm." });

/* ---- at1: advanceTime drifts but does NOT advance the turn clock (§8) ---- */
{
  const m = new NPCMind({ transport: mock() });
  const hunger0 = m.needs.hunger;
  const applied = m.advanceTime(5);
  check("at1 turn counter untouched", m.turn === 0, "turn=" + m.turn);
  check("at1 returns ticks applied", applied === 5, applied);
  check("at1 needs drifted (hunger climbed)", m.needs.hunger > hunger0,
    hunger0 + " -> " + m.needs.hunger);
}

/* ---- at2: one drift tick == tick() minus the turn++ (behavior preserved) ---- */
{
  const a = new NPCMind({ transport: mock() });
  const b = new NPCMind({ transport: mock() });
  a.emotions.anger = 80; b.emotions.anger = 80;   // identical start
  a.tick();              // turn++ then drift
  b.advanceTime(1);      // drift only
  check("at2 tick and advanceTime(1) drift identically (hunger)",
    a.needs.hunger === b.needs.hunger, a.needs.hunger + " vs " + b.needs.hunger);
  check("at2 tick and advanceTime(1) drift identically (anger)",
    a.emotions.anger === b.emotions.anger, a.emotions.anger + " vs " + b.emotions.anger);
  check("at2 only tick() advanced the turn", a.turn === 1 && b.turn === 0);
}

/* ---- at3: time heals — sustained emotions cool toward baseline ---- */
{
  const m = new NPCMind({ transport: mock() });
  m.emotions.anger = 90;
  m.advanceTime(40);
  check("at3 anger decays toward baseline over hours", m.emotions.anger < 10,
    "anger=" + m.emotions.anger);
}

/* ---- at4: N hours == N drift ticks ---- */
{
  const many = new NPCMind({ transport: mock() });
  const stepwise = new NPCMind({ transport: mock() });
  many.advanceTime(6);
  for (let i = 0; i < 6; i++) stepwise.advanceTime(1);
  check("at4 advanceTime(6) == 6x advanceTime(1)", many.needs.hunger === stepwise.needs.hunger,
    many.needs.hunger + " vs " + stepwise.needs.hunger);
}

/* ---- at5: guards (§7.4 finite non-negative only) ---- */
{
  const m = new NPCMind({ transport: mock() });
  throws("at5 negative rejected", () => m.advanceTime(-1));
  throws("at5 infinite rejected", () => m.advanceTime(Infinity));
  throws("at5 NaN rejected", () => m.advanceTime(NaN));
  const before = m.needs.hunger;
  check("at5 zero hours is a no-op", m.advanceTime(0) === 0 && m.needs.hunger === before);
}

summary();
