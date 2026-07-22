const { NPCMind } = require("../npc_mind.js");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}

// Mock transport: routes by prompt content. Topic-tree prompts get a tree;
// dialogue prompts get a tone+reply. Records every call for inspection.
function makeMockTransport(opts = {}) {
  const calls = [];
  const fn = async (system, user, maxTokens) => {
    calls.push({ system, user, maxTokens });
    if (system.includes("HIERARCHICAL TOPIC TREE")) {
      return JSON.stringify(opts.tree || {
        topics: [
          { topic: "Greetings", summary: "Player introduced themselves.", importance: 2, children: [] },
          { topic: "The chapel", summary: "Player asked what this place is.", importance: 4,
            children: [{ topic: "The altar", summary: "Why she polishes it.", importance: 3, children: [] }] }
        ]
      });
    }
    return JSON.stringify(opts.dialogue || { tone: "neutral", reply: "Mm." });
  };
  fn.calls = calls;
  return fn;
}

(async () => {

  /* ---- t1: construction sanity ---- */
  {
    const m = new NPCMind({ name: "Test", transport: makeMockTransport() });
    const s = m.getSnapshot();
    check("t1 needs at starts", s.needs.hunger.value === 20 && s.needs.pain.value === 0);
    check("t1 emotions at baselines", s.emotions.joy.value === 30 && s.emotions.anger.value === 5);
    check("t1 relationship defaults", s.relationship.trust === 30 && s.relationship.patience === 70);
  }

  /* ---- t2: tick drift directions ---- */
  {
    const m = new NPCMind({ transport: makeMockTransport() });
    m.needs.pain = 40; m.emotions.anger = 50; m.relationship.patience = 40;
    for (let i = 0; i < 10; i++) m.tick();
    check("t2 hunger climbs", m.needs.hunger > 20, "hunger=" + m.needs.hunger);
    check("t2 pain heals toward 0", m.needs.pain < 40, "pain=" + m.needs.pain);
    check("t2 anger decays toward baseline", m.emotions.anger < 50, "anger=" + m.emotions.anger);
    check("t2 patience regenerates", m.relationship.patience > 40, "patience=" + m.relationship.patience);
  }

  /* ---- t3: personality scaling ---- */
  {
    const agreeable = new NPCMind({ personality: { A: 0.9, N: 0.5 }, transport: makeMockTransport() });
    const disagreeable = new NPCMind({ personality: { A: 0.1, N: 0.5 }, transport: makeMockTransport() });
    agreeable.applyTone("hostile");
    disagreeable.applyTone("hostile");
    check("t3 disagreeable angers harder", disagreeable.emotions.anger > agreeable.emotions.anger,
      `dis=${disagreeable.emotions.anger} agr=${agreeable.emotions.anger}`);
  }

  /* ---- t4: opposite suppression ---- */
  {
    const m = new NPCMind({ transport: makeMockTransport() });
    const sadBefore = m.emotions.sadness;
    m._nudgeEmotion("joy", 20);
    check("t4 raising joy suppresses sadness", m.emotions.sadness < sadBefore,
      `sadness ${sadBefore} -> ${m.emotions.sadness}`);
  }

  /* ---- t5: dyads + intensity labels ---- */
  {
    const m = new NPCMind({ transport: makeMockTransport() });
    m.emotions.joy = 70; m.emotions.trust = 60;
    check("t5 joy+trust = love", m.dominantDyad() === "love", m.dominantDyad());
    m.emotions.anger = 80;
    check("t5 anger 80 labeled rage", m.emotionLabel("anger") === "rage", m.emotionLabel("anger"));
    m.emotions.anger = 20;
    check("t5 anger 20 labeled annoyance", m.emotionLabel("anger") === "annoyance", m.emotionLabel("anger"));
  }

  /* ---- t6: Maslow prepotency ---- */
  {
    const m = new NPCMind({ transport: makeMockTransport() });
    m.needs.hunger = 85; m.needs.esteem = 90;
    check("t6 lower tier dominates", m.dominantNeed() === "hunger", m.dominantNeed());
    m.needs.hunger = 30;
    check("t6 esteem dominates when hunger low", m.dominantNeed() === "esteem", m.dominantNeed());
  }

  /* ---- t7: respond() flow + F1 rotation ---- */
  {
    const transport = makeMockTransport({ dialogue: { tone: "hostile", reply: "Back off." } });
    const m = new NPCMind({ transport });
    const angerBefore = m.emotions.anger;
    const out = await m.respond("you're pathetic");
    check("t7 reply surfaced", out.reply === "Back off.", out.reply);
    check("t7 tone applied by engine", m.emotions.anger > angerBefore,
      `anger ${angerBefore} -> ${m.emotions.anger}`);
    check("t7 tone reported", out.tone === "hostile", out.tone);
    await m.respond("second");
    await m.respond("third");
    await m.respond("fourth");
    check("t7 F1 caps at 3", m.memory.lastPlayerUtterances.length === 3,
      JSON.stringify(m.memory.lastPlayerUtterances));
    check("t7 F1 oldest dropped", m.memory.lastPlayerUtterances[0] === "second",
      m.memory.lastPlayerUtterances[0]);
    check("t7 npc replies capped at 2", m.memory.lastNpcReplies.length === 2);
  }

  /* ---- t8: F2 topic tree — async, non-blocking, validated ---- */
  {
    const transport = makeMockTransport();
    const m = new NPCMind({ transport });
    await m.respond("hello, what is this place?");
    // Tree update is fire-and-forget; must not be applied synchronously here
    // unless it already resolved. Flush to guarantee completion:
    await m.flushTopicUpdates();
    check("t8 tree updated after flush", m.topicTree.topics.length === 2,
      JSON.stringify(m.topicTree).slice(0, 120));
    check("t8 tree ordered by importance", m.topicTree.topics[0].topic === "The chapel");
    check("t8 nested child preserved", m.topicTree.topics[0].children.length === 1);
    // Verify the dialogue prompt embeds the tree afterwards
    await m.respond("tell me more");
    const lastDialogueCall = transport.calls.filter(c => !c.system.includes("HIERARCHICAL TOPIC TREE")).pop();
    check("t8 tree rendered into dialogue prompt", lastDialogueCall.system.includes("The chapel"));
    check("t8 last-3 player messages in prompt", lastDialogueCall.system.includes("tell me more"));
  }

  /* ---- t9: F2 pruning of oversized/malformed trees ---- */
  {
    const bigTree = { topics: [] };
    for (let i = 0; i < 12; i++) {
      bigTree.topics.push({ topic: "T" + i, summary: "x".repeat(500), importance: 99,
        children: [{ topic: "c", summary: "y", importance: 0,
          children: [{ topic: "too deep", summary: "z", importance: 3, children: [] }] }] });
    }
    const transport = makeMockTransport({ tree: bigTree });
    const m = new NPCMind({ transport });
    await m.respond("hi");
    await m.flushTopicUpdates();
    check("t9 top-level capped at 6", m.topicTree.topics.length === 6, m.topicTree.topics.length);
    check("t9 importance clamped 1-5", m.topicTree.topics[0].importance === 5);
    check("t9 summary truncated", m.topicTree.topics[0].summary.length <= 160);
    check("t9 depth capped", m.topicTree.topics[0].children[0].children.length === 0);
  }

  /* ---- t10: topic call failure never breaks the conversation ---- */
  {
    const transport = async (system) => {
      if (system.includes("HIERARCHICAL TOPIC TREE")) throw new Error("network down");
      return JSON.stringify({ tone: "kind", reply: "Thanks." });
    };
    const m = new NPCMind({ transport });
    const out = await m.respond("you seem nice");
    await m.flushTopicUpdates();
    check("t10 conversation survives tree failure", out.reply === "Thanks.");
    check("t10 tree unchanged on failure", m.topicTree.topics.length === 0);
  }

  /* ---- t11: dialogue-call failure falls back gracefully ---- */
  {
    const transport = async () => "not json at all";
    const m = new NPCMind({ transport, fallbackReply: "..." });
    const out = await m.respond("hello?");
    check("t11 fallback reply on parse failure", out.reply === "...");
    check("t11 tone falls back to neutral", out.tone === "neutral");
  }

  /* ---- t12: unknown tone coerced to neutral ---- */
  {
    const transport = makeMockTransport({ dialogue: { tone: "sarcastic_menace", reply: "Hm." } });
    const m = new NPCMind({ transport });
    const out = await m.respond("whatever");
    check("t12 invalid tone -> neutral", out.tone === "neutral", out.tone);
  }

  /* ---- t13: lash_out event, deterministic via injected rng ---- */
  {
    const transport = makeMockTransport({ dialogue: { tone: "hostile", reply: "Enough." } });
    // rng sequence: [steel roll fails -> composure breaks, lash_out roll passes, magnitude]
    const seq = [0.99, 0.0, 0.0, 0.0, 0.0];
    const m = new NPCMind({ transport, rng: () => (seq.length ? seq.shift() : 0.0) });
    m.emotions.anger = 95; m.relationship.patience = 5; m.relationship.fear = 0;
    m.willpower.current = 0; // depleted: no restraint left between urge and action
    const out = await m.respond("worthless hag");
    check("t13 composure broke first", out.events.some(e => e.type === "composure_break"),
      JSON.stringify(out.events));
    check("t13 lash_out fired", out.events.some(e => e.type === "lash_out"),
      JSON.stringify(out.events));
    check("t13 anger vented after lashing out", m.emotions.anger < 95, m.emotions.anger);
  }

  /* ---- t14: stimuli ---- */
  {
    const m = new NPCMind({ transport: makeMockTransport() });
    m.needs.hunger = 80;
    m.applyStimulus("fed");
    check("t14 fed lowers hunger", m.needs.hunger === 40, m.needs.hunger);
    check("t14 unknown stimulus rejected", m.applyStimulus("tickled") === false);
  }

  /* ---- t15: serialize / deserialize round trip ---- */
  {
    const transport = makeMockTransport();
    const m = new NPCMind({ transport });
    await m.respond("remember me");
    await m.flushTopicUpdates();
    m.needs.hunger = 66; m.emotions.anger = 44; m.relationship.trust = 71;
    const data = JSON.parse(JSON.stringify(m.serialize()));
    const m2 = NPCMind.deserialize({ transport }, data);
    check("t15 needs restored", m2.needs.hunger === 66);
    check("t15 emotions restored", m2.emotions.anger === 44);
    check("t15 relationship restored", m2.relationship.trust === 71);
    check("t15 memory restored", m2.memory.lastPlayerUtterances[0] === "remember me");
    check("t15 topic tree restored", m2.topicTree.topics.length === m.topicTree.topics.length);
  }

  /* ---- t16: mood EMA moves with sustained emotion ---- */
  {
    const m = new NPCMind({ transport: makeMockTransport() });
    m.emotions.anger = 90; m.emotions.fear = 60; m.emotions.joy = 0;
    for (let i = 0; i < 3; i++) { m.tick(); m.emotions.anger = 90; m.emotions.fear = 60; m.emotions.joy = 0; }
    check("t16 mood valence negative under sustained anger", m.mood.valence < 0, m.mood.valence);
    check("t16 mood arousal positive under sustained anger", m.mood.arousal > 0, m.mood.arousal);
    check("t16 mood label agitated", m.moodLabel() === "agitated", m.moodLabel());
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
