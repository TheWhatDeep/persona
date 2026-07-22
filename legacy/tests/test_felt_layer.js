const { NPCMind } = require("../npc_mind.js");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}
const near = (a, b, eps = 0.02) => Math.abs(a - b) < eps;

function mockTransport() {
  return async (system) => {
    if (system.includes("HIERARCHICAL TOPIC TREE")) return JSON.stringify({ topics: [] });
    return JSON.stringify({ tone: "neutral", reply: "Mm." });
  };
}

(async () => {

  /* ---- f1: amplifier curve ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    check("f1 amp is 1.0 at full composure", m.feltAmplifier() === 1, m.feltAmplifier());
    m.willpower.current = m.willpower.max * 0.3;
    check("f1 amp still 1.0 at the 30% boundary", m.feltAmplifier() === 1, m.feltAmplifier());
    m.willpower.current = m.willpower.max * 0.15;
    check("f1 amp 1.25 at 15% composure", near(m.feltAmplifier(), 1.25), m.feltAmplifier());
    m.willpower.current = 0;
    check("f1 amp maxes at 1.5 when empty", near(m.feltAmplifier(), 1.5), m.feltAmplifier());
    m.willpower.current = m.willpower.max; m._broken = true;
    check("f1 broken pins amp at max regardless of pool", near(m.feltAmplifier(), 1.5), m.feltAmplifier());
  }

  /* ---- f2: felt values clamp; truth untouched ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.needs.hunger = 70; m._broken = true;
    check("f2 felt hunger clamps at 100", m.feltNeed("hunger") === 100, m.feltNeed("hunger"));
    check("f2 stored hunger untouched", m.needs.hunger === 70, m.needs.hunger);
    const snap = m.getSnapshot();
    check("f2 snapshot separates value from felt",
      snap.needs.hunger.value === 70 && snap.needs.hunger.felt === 100,
      JSON.stringify(snap.needs.hunger));
  }

  /* ---- f3: depletion flips Maslow dominance to the body ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.needs.esteem = 65; m.needs.hunger = 45;
    m.needs.social = 10; m.needs.purpose = 20; m.needs.thirst = 10; m.needs.fatigue = 10;
    check("f3 composed mind: esteem dominates (only urgent need)",
      m.dominantNeed() === "esteem", m.dominantNeed());
    m._broken = true;
    check("f3 broken mind: felt hunger crosses urgency, tier 1 wins",
      m.dominantNeed() === "hunger", m.dominantNeed());
  }

  /* ---- f4: regulation failure — negative decay degrades with composure ---- */
  {
    const a = new NPCMind({ transport: mockTransport() });
    const b = new NPCMind({ transport: mockTransport() });
    a.emotions.anger = 80; b.emotions.anger = 80;
    b.willpower.current = 0; b._broken = true;
    a.tick(); b.tick();
    check("f4 broken mind's anger decays slower", b.emotions.anger > a.emotions.anger,
      `broken ${b.emotions.anger} vs composed ${a.emotions.anger}`);
    check("f4 composed decay is full rate (80 -> 77)", near(a.emotions.anger, 77, 0.5), a.emotions.anger);
    check("f4 broken decay is quarter rate (80 -> 79.25)", near(b.emotions.anger, 79.25, 0.5), b.emotions.anger);
  }

  /* ---- f5: allostatic load — fatigue accumulates faster while depleted ---- */
  {
    const a = new NPCMind({ transport: mockTransport() });
    const b = new NPCMind({ transport: mockTransport() });
    b.willpower.current = 0; b._broken = true;
    for (let i = 0; i < 5; i++) { a.tick(); b.tick(); }
    check("f5 broken mind tires faster", b.needs.fatigue > a.needs.fatigue,
      `broken ${b.needs.fatigue} vs composed ${a.needs.fatigue}`);
    check("f5 the cost is bounded (+1/tick)", near(b.needs.fatigue - a.needs.fatigue, 5, 0.5),
      b.needs.fatigue - a.needs.fatigue);
  }

  /* ---- f6: NO spiral by default — hunger drift identical when broken ---- */
  {
    const a = new NPCMind({ transport: mockTransport() });
    const b = new NPCMind({ transport: mockTransport() });
    b.willpower.current = 0; b._broken = true;
    for (let i = 0; i < 5; i++) { a.tick(); b.tick(); }
    check("f6 broken mind's hunger drifts at the normal rate (truth intact)",
      near(a.needs.hunger, b.needs.hunger, 0.001),
      `composed ${a.needs.hunger} vs broken ${b.needs.hunger}`);
  }

  /* ---- f7: spiralMode opt-in — literal inflation while broken ---- */
  {
    const off = new NPCMind({ transport: mockTransport() });
    const on = new NPCMind({ transport: mockTransport(), spiralMode: true });
    off.willpower.current = 0; off._broken = true;
    on.willpower.current = 0; on._broken = true;
    for (let i = 0; i < 5; i++) { off.tick(); on.tick(); }
    check("f7 spiralMode inflates hunger while broken", on.needs.hunger > off.needs.hunger,
      `spiral ${on.needs.hunger} vs default ${off.needs.hunger}`);
    check("f7 spiralMode inflates thirst while broken", on.needs.thirst > off.needs.thirst,
      `spiral ${on.needs.thirst} vs default ${off.needs.thirst}`);
    const composedSpiral = new NPCMind({ transport: mockTransport(), spiralMode: true });
    const composedPlain = new NPCMind({ transport: mockTransport() });
    for (let i = 0; i < 5; i++) { composedSpiral.tick(); composedPlain.tick(); }
    check("f7 spiralMode inert while composed", near(composedSpiral.needs.hunger, composedPlain.needs.hunger, 0.001));
  }

  /* ---- f8: serialization always writes the truth ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.needs.hunger = 70; m._broken = true;
    const data = m.serialize();
    check("f8 serialized hunger is the true value", data.needs.hunger === 70, data.needs.hunger);
  }

  /* ---- f9: prompt shows felt values + amplification cue ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.needs.hunger = 60; m._broken = true; m.willpower.current = 0;
    const brief = m._buildStateBrief();
    check("f9 brief shows felt hunger (90/100)", brief.includes("Hunger 90/100"),
      (brief.match(/Hunger [\d.]+\/100/) || [""])[0]);
    check("f9 amplification cue present when depleted", brief.includes("amplifying everything"));

    const c = new NPCMind({ transport: mockTransport() });
    c.needs.hunger = 60;
    const cbrief = c._buildStateBrief();
    check("f9 composed brief shows true hunger (60/100)", cbrief.includes("Hunger 60/100"),
      (cbrief.match(/Hunger [\d.]+\/100/) || [""])[0]);
    check("f9 no amplification cue while composed", !cbrief.includes("amplifying everything"));
  }

  /* ---- f10: anti-spiral rule — regulation load reads TRUE values ---- */
  {
    const a = new NPCMind({ transport: mockTransport() });
    const b = new NPCMind({ transport: mockTransport() });
    a.emotions.anger = 60; b.emotions.anger = 60;
    b.willpower.current = b.willpower.max * 0.05; // deep depletion, amp active
    check("f10 regulation load identical despite amplification",
      near(a._regulationLoad(), b._regulationLoad(), 0.001),
      `composed ${a._regulationLoad()} vs depleted ${b._regulationLoad()}`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
