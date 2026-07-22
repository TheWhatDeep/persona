const { NPCMind } = require("../npc_mind.js");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}
const near = (a, b, eps = 0.05) => Math.abs(a - b) < eps;

function mockTransport() {
  return async (system) => {
    if (system.includes("HIERARCHICAL TOPIC TREE")) return JSON.stringify({ topics: [] });
    return JSON.stringify({ tone: "neutral", reply: "Mm." });
  };
}

(async () => {

  /* ---- m1: initialization ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    check("m1 default neutral character and state", m.moralCharacter === 0 && m.moralState === 0);
    check("m1 default tier neutral", m.moralTier() === "neutral");
    const saint = new NPCMind({ transport: mockTransport(), moralCharacter: 60 });
    check("m1 state starts at configured baseline", saint.moralState === 60);
    check("m1 plasticity off by default", saint.plasticityMode === false);
  }

  /* ---- m2: word deltas with 1.75x corruption asymmetry ---- */
  {
    const a = new NPCMind({ transport: mockTransport() });
    a.applyTone("hostile");
    check("m2 hostile word corrodes with asymmetry (-0.8 * 1.75 = -1.4)",
      near(a.moralState, -1.4), a.moralState);
    const b = new NPCMind({ transport: mockTransport() });
    b.applyTone("kind");
    check("m2 kind word uplifts at face value (+0.4)", near(b.moralState, 0.4), b.moralState);
  }

  /* ---- m3: acts vastly outweigh words ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.applyStimulus("harmed");
    check("m3 being harmed corrodes heavily (-8 * 1.75 = -14)", near(m.moralState, -14, 0.5), m.moralState);
    const w = new NPCMind({ transport: mockTransport() });
    w.applyStimulus("witnessed_cruelty");
    check("m3 witnessing cruelty corrodes (-6 * 1.75 = -10.5)", near(w.moralState, -10.5, 0.5), w.moralState);
    const k = new NPCMind({ transport: mockTransport() });
    k.applyStimulus("protected");
    check("m3 being protected uplifts (+3)", near(k.moralState, 3, 0.1), k.moralState);
  }

  /* ---- m4: diminishing returns on repeated identical tones ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.applyTone("kind"); const d1 = m.moralState;
    m.applyTone("kind"); const d2 = m.moralState - d1;
    m.applyTone("kind"); const d3 = m.moralState - d1 - d2;
    check("m4 first kind = +0.4", near(d1, 0.4), d1);
    check("m4 second kind halved", near(d2, 0.2), d2);
    check("m4 third kind a third", near(d3, 0.1333, 0.01), d3);
    m.applyTone("hostile");
    const afterHostile = m.moralState;
    check("m4 switching tone resets streak (hostile at full -1.4)",
      near(d1 + d2 + d3 - 1.4, afterHostile, 0.01), afterHostile);
  }

  /* ---- m5: depletion amplifies corruption (reduced moral awareness) ---- */
  {
    const composed = new NPCMind({ transport: mockTransport() });
    const depleted = new NPCMind({ transport: mockTransport() });
    depleted.willpower.current = 0;
    composed.applyTone("hostile");
    depleted.applyTone("hostile");
    check("m5 depleted mind corrodes faster (-1.4 vs -2.03)",
      depleted.moralState < composed.moralState &&
      near(composed.moralState, -1.4) && near(depleted.moralState, -2.03),
      `composed ${composed.moralState} vs depleted ${depleted.moralState}`);
  }

  /* ---- m6: moral identity protects against corrosion ---- */
  {
    const saint = new NPCMind({ transport: mockTransport(), moralCharacter: 80 });
    const neutral = new NPCMind({ transport: mockTransport() });
    saint.applyStimulus("harmed");
    neutral.applyStimulus("harmed");
    const saintDelta = saint.moralState - 80;
    const neutralDelta = neutral.moralState - 0;
    check("m6 high character dampens corruption (identity 0.6x: -8.4 vs -14)",
      near(saintDelta, -8.4, 0.2) && near(neutralDelta, -14, 0.2),
      `saint ${saintDelta} vs neutral ${neutralDelta}`);
  }

  /* ---- m7: elastic regression toward character, slowest layer ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.moralState = -30;
    m.tick();
    check("m7 one tick heals at most 0.2", near(m.moralState, -29.8), m.moralState);
    for (let i = 0; i < 50; i++) m.tick();
    check("m7 regression continues toward baseline", m.moralState > -22 && m.moralState < -15,
      m.moralState);
  }

  /* ---- m8: tier thresholds ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.moralState = -26; check("m8 -26 = spite", m.moralTier() === "spite", m.moralTier());
    m.moralState = -56; check("m8 -56 = hostility", m.moralTier() === "hostility", m.moralTier());
    m.moralState = -81; check("m8 -81 = violence", m.moralTier() === "violence", m.moralTier());
    m.moralState = 45;  check("m8 +45 = benevolent", m.moralTier() === "benevolent", m.moralTier());
    m.moralState = 0;   check("m8 0 = neutral", m.moralTier() === "neutral", m.moralTier());
  }

  /* ---- m9: dispositional repertoire events, deepest tier only ---- */
  {
    const spiteful = new NPCMind({ transport: mockTransport(), rng: () => 0.0 });
    spiteful.moralState = -50;
    const ev1 = spiteful.rollEvents();
    check("m9 spite tier rolls cruel_remark", ev1.some(e => e.type === "cruel_remark"), JSON.stringify(ev1));

    const hostileM = new NPCMind({ transport: mockTransport(), rng: () => 0.0 });
    hostileM.moralState = -70;
    const ev2 = hostileM.rollEvents();
    check("m9 hostility tier rolls threatens (not cruel_remark)",
      ev2.some(e => e.type === "threatens") && !ev2.some(e => e.type === "cruel_remark"),
      JSON.stringify(ev2));

    const violent = new NPCMind({ transport: mockTransport(), rng: () => 0.0 });
    violent.moralState = -90;
    const ev3 = violent.rollEvents();
    check("m9 violence tier rolls unprovoked_violence", ev3.some(e => e.type === "unprovoked_violence"),
      JSON.stringify(ev3));

    const kind = new NPCMind({ transport: mockTransport(), rng: () => 0.0 });
    kind.moralState = 65;
    const ev4 = kind.rollEvents();
    const pro = ev4.find(e => e.type === "prosocial_gesture");
    check("m9 benevolent tier rolls prosocial_gesture with flavor", pro && !!pro.flavor, JSON.stringify(ev4));

    const neutralM = new NPCMind({ transport: mockTransport(), rng: () => 0.0 });
    const ev5 = neutralM.rollEvents();
    check("m9 neutral tier rolls no dispositional events",
      !ev5.some(e => ["cruel_remark", "threatens", "unprovoked_violence", "prosocial_gesture"].includes(e.type)),
      JSON.stringify(ev5));
  }

  /* ---- m10: corroded morality lowers the lash-out threshold ---- */
  {
    // Same anger, same depleted willpower; only morality differs.
    const mk = (moralState) => {
      const m = new NPCMind({ transport: mockTransport(), rng: () => 0.0 });
      m.emotions.anger = 55;
      m.willpower.current = 0;
      m._broken = true; // skip the resolve test; restraint zero
      m.relationship.fear = 0;
      m.moralState = moralState;
      return m;
    };
    const corrupt = mk(-80);
    const neutral = mk(0);
    const corruptLash = corrupt.rollEvents().some(e => e.type === "lash_out");
    const neutralLash = neutral.rollEvents().some(e => e.type === "lash_out");
    check("m10 corrupted mind lashes out below the neutral threshold", corruptLash === true);
    check("m10 neutral mind holds at the same anger", neutralLash === false);
  }

  /* ---- m11: plasticity — permanent character drift, opt-in only ---- */
  {
    const fixed = new NPCMind({ transport: mockTransport() });
    const plastic = new NPCMind({ transport: mockTransport(), plasticityMode: true });
    for (let i = 0; i < 40; i++) {
      fixed.moralState = -60; fixed.tick();
      plastic.moralState = -60; plastic.tick();
    }
    check("m11 baseline immovable by default", fixed.moralCharacter === 0, fixed.moralCharacter);
    check("m11 plasticity drags the baseline (-0.05/tick -> -2)",
      near(plastic.moralCharacter, -2, 0.1), plastic.moralCharacter);
  }

  /* ---- m12: prompt integration ---- */
  {
    const m = new NPCMind({ transport: mockTransport() });
    m.moralState = -60;
    const brief = m._buildStateBrief();
    check("m12 hostility tier speaks in disengagement language",
      brief.includes("Moral disposition") && brief.includes("justified"),
      (brief.match(/Moral disposition:.*/) || [""])[0].slice(0, 80));
    m.moralState = 50;
    check("m12 benevolent tier speaks in generosity language",
      m._buildStateBrief().includes("Generosity comes naturally"));
    m.moralState = 0;
    check("m12 neutral tier says nothing", !m._buildStateBrief().includes("Moral disposition"));
  }

  /* ---- m13: serialization round trip, including drifted baseline ---- */
  {
    const transport = mockTransport();
    const m = new NPCMind({ transport, plasticityMode: true });
    m.moralCharacter = -12; m.moralState = -48;
    const data = JSON.parse(JSON.stringify(m.serialize()));
    const m2 = NPCMind.deserialize({ transport }, data);
    check("m13 character restored", m2.moralCharacter === -12, m2.moralCharacter);
    check("m13 state restored", m2.moralState === -48, m2.moralState);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
