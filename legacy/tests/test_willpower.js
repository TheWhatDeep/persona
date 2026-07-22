const { NPCMind } = require("../npc_mind.js");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}

function mockTransport(dialogue) {
  return async (system, user, maxTokens) => {
    if (system.includes("HIERARCHICAL TOPIC TREE")) return JSON.stringify({ topics: [] });
    mockTransport.lastSystem = system;
    return JSON.stringify(dialogue || { tone: "neutral", reply: "Mm." });
  };
}

(async () => {

  /* ---- w1: capacity derived from BSCS-correlated traits ---- */
  {
    const highC = new NPCMind({ personality: { C: 0.9, N: 0.3 }, transport: mockTransport() });
    const lowC  = new NPCMind({ personality: { C: 0.1, N: 0.3 }, transport: mockTransport() });
    const highN = new NPCMind({ personality: { C: 0.5, N: 0.9 }, transport: mockTransport() });
    const lowN  = new NPCMind({ personality: { C: 0.5, N: 0.1 }, transport: mockTransport() });
    check("w1 conscientiousness raises capacity", highC.willpower.max > lowC.willpower.max,
      `${highC.willpower.max} vs ${lowC.willpower.max}`);
    check("w1 neuroticism lowers capacity", highN.willpower.max < lowN.willpower.max,
      `${highN.willpower.max} vs ${lowN.willpower.max}`);
    check("w1 pool starts full", highC.willpower.current === highC.willpower.max);
  }

  /* ---- w2: sustained regulation load drains the pool ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    const start = m.willpower.current;
    for (let i = 0; i < 8; i++) { m.emotions.anger = 90; m.emotions.fear = 70; m.tick(); }
    check("w2 holding strong emotions drains willpower", m.willpower.current < start,
      `${start} -> ${m.willpower.current}`);
  }

  /* ---- w3: despair multiplies drain (learned helplessness coupling) ---- */
  {
    const a = new NPCMind({ transport: mockTransport() });
    const b = new NPCMind({ transport: mockTransport() });
    b.hopelessness = 90; b.needs.purpose = 90; // despairing mind
    for (let i = 0; i < 8; i++) {
      a.emotions.anger = 90; a.emotions.fear = 70; a.tick();
      b.emotions.anger = 90; b.emotions.fear = 70; b.tick();
    }
    check("w3 despairing mind drains faster", b.willpower.current < a.willpower.current,
      `despairing ${b.willpower.current} vs baseline ${a.willpower.current}`);
  }

  /* ---- w4: recovery when calm and positive; despair chokes it ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.willpower.current = 30;
    for (let i = 0; i < 10; i++) { m.emotions.joy = 70; m.tick(); }
    check("w4 willpower recovers under calm positive state", m.willpower.current > 30,
      m.willpower.current);

    const d = new NPCMind({ transport: mockTransport() });
    d.willpower.current = 30; d.hopelessness = 95; d.needs.purpose = 95;
    const dm = new NPCMind({ transport: mockTransport() });
    dm.willpower.current = 30;
    for (let i = 0; i < 10; i++) {
      d.emotions.joy = 70; d.emotions.sadness = 15; d.tick();
      dm.emotions.joy = 70; dm.emotions.sadness = 15; dm.tick();
    }
    check("w4 despair slows recovery", d.willpower.current < dm.willpower.current,
      `despairing ${d.willpower.current} vs baseline ${dm.willpower.current}`);
  }

  /* ---- w5: felt vs restrained — willpower stands between urge and act ---- */
  {
    const full = new NPCMind({ transport: mockTransport() });
    const empty = new NPCMind({ transport: mockTransport() });
    full.emotions.anger = 90; empty.emotions.anger = 90;
    empty.willpower.current = 0;
    const fu = full.behaviorUrges().find(u => u.urge === "lash_out");
    const eu = empty.behaviorUrges().find(u => u.urge === "lash_out");
    check("w5 depleted mind FEELS the urge harder (perceptual amplification)",
      eu.score > fu.score, `${eu.score} vs ${fu.score}`);
    check("w5 full willpower restrains the act", fu.restrained < fu.score,
      `restrained ${fu.restrained} vs felt ${fu.score}`);
    check("w5 empty pool restrains nothing", eu.restrained === eu.score);
    check("w5 restrained gap favors the composed mind", fu.restrained < eu.restrained,
      `${fu.restrained} vs ${eu.restrained}`);
    const bond = full.behaviorUrges().find(u => u.urge === "bond");
    check("w5 prosocial urges are not suppressed", bond.restrained === bond.score);
  }

  /* ---- w6: resolve test — steeled path ---- */
  {
    const m = new NPCMind({ personality: { C: 1.0 }, transport: mockTransport(), rng: () => 0.0 });
    m.willpower.current = 2;
    const events = m.rollEvents();
    check("w6 steeled outcome fires", events.some(e => e.type === "steeled"), JSON.stringify(events));
    check("w6 steeled restores partial pool", m.willpower.current === Math.round(m.willpower.max * 0.45),
      m.willpower.current);
    check("w6 not broken after steeling", m._broken === false);
  }

  /* ---- w7: resolve test — break path, flavored by dominant emotion ---- */
  {
    const seq = [0.99, 0.99, 0.99, 0.99];
    const m = new NPCMind({ transport: mockTransport(), rng: () => (seq.length ? seq.shift() : 0.99) });
    m.willpower.current = 2; m.emotions.sadness = 90; m.emotions.anger = 10;
    const events = m.rollEvents();
    const brk = events.find(e => e.type === "composure_break");
    check("w7 composure break fires", !!brk, JSON.stringify(events));
    check("w7 break flavored by dominant emotion", brk && brk.flavor === "breakdown", brk && brk.flavor);
    check("w7 broken flag set", m._broken === true);
    check("w7 label reads broken", m.composureLabel() === "broken");

    // Hysteresis: partial recovery isn't enough to mend
    m.willpower.current = m.willpower.max * 0.2;
    m.tick();
    check("w7 still broken at 20% recovery", m._broken === true);
    m.willpower.current = m.willpower.max * 0.5;
    m.tick();
    check("w7 mends past hysteresis threshold", m._broken === false);
  }

  /* ---- w8: supportive tones restore willpower ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.willpower.current = 30;
    m.applyTone("comforting");
    check("w8 comforting restores willpower", m.willpower.current === 34, m.willpower.current);
    m.applyStimulus("rested");
    check("w8 rested stimulus restores willpower, capped at max",
      m.willpower.current === Math.min(59, m.willpower.max) && m.willpower.current === m.willpower.max,
      `current ${m.willpower.current}, max ${m.willpower.max}`);
  }

  /* ---- w9: prompt integration ---- */
  {
    const transport = mockTransport({ tone: "neutral", reply: "..." });
    const m = new NPCMind({ transport });
    m.willpower.current = m.willpower.max * 0.2; // slipping
    await m.respond("hello");
    check("w9 self-control line in prompt", mockTransport.lastSystem.includes("Self-control:"),
      (mockTransport.lastSystem.match(/Self-control:.*/) || [""])[0]);

    const d = new NPCMind({ transport });
    d.hopelessness = 95; d.emotions.sadness = 80; d.needs.purpose = 90;
    await d.respond("hello");
    check("w9 despair line appears when despairing", mockTransport.lastSystem.includes("deep despair"),
      String(d.despairIndex()));
  }

  /* ---- w10: serialization round trip ---- */
  {
    const transport = mockTransport();
    const m = new NPCMind({ transport });
    m.willpower.current = 12; m.hopelessness = 44; m._broken = true;
    const data = JSON.parse(JSON.stringify(m.serialize()));
    const m2 = NPCMind.deserialize({ transport }, data);
    check("w10 willpower restored", m2.willpower.current === 12, m2.willpower.current);
    check("w10 hopelessness restored", m2.hopelessness === 44);
    check("w10 broken flag restored", m2._broken === true);
  }

  /* ---- w11: composure labels ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.willpower.current = m.willpower.max;        check("w11 composed", m.composureLabel() === "composed");
    m.willpower.current = m.willpower.max * 0.4;  check("w11 strained", m.composureLabel() === "strained");
    m.willpower.current = m.willpower.max * 0.2;  check("w11 slipping", m.composureLabel() === "slipping");
    m.willpower.current = m.willpower.max * 0.05; check("w11 breaking", m.composureLabel() === "breaking");
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
