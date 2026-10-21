const { Persona } = require("../src/persona.js");
const { nullTransport, mockTransport } = require("../src/transport.js");
const { check, summary } = require("./_harness.js");

function buildPersona() {
  const doc = {
    format: "twd.persona/1", ruleset: "persona-core/1.0.0",
    meta: { name: "Maren", contentVersion: "1.0.0" },
    identity: { characterId: "urn:persona:demo:maren", instanceId: "maren" },
    sheet: {
      name: "Maren", disclosure: "hybrid", background: "the chapel caretaker",
      taboos: [{ text: "will not hold or accept a key", restrict: { all: [{ actionIn: ["accept", "pick_up"] }, { targetHasAnyTag: ["key"] }] } }],
      secrets: [{ id: "S3", content: "Liss is buried beneath the altar.", gate: { trust: 75, requires: ["reciprocity"] } }]
    },
    body: { abilities: { STR: 12, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 }, hp: { current: 9, max: 9, temp: 0 }, ac: 12, speed: 30, proficiency: 2, saves: {}, skills: {}, conditions: [], resources: {} },
    repertoire: [
      { id: "strike", kind: "attack", targeting: { kind: "entity", min: 1, max: 1 }, effects: [{ type: "damage", amount: "1d6+STR" }], tags: ["offensive", "attack"] },
      { id: "bar_door", kind: "utility", targeting: { kind: "entity", min: 1, max: 1, filters: ["door"] }, requires: { all: [{ hostPredicate: "door.exists" }] }, effects: [{ type: "environment.flag", flag: "door_barred" }], tags: ["defensive"] }
    ],
    mind: { personality: {}, moralCharacter: 0, config: {}, state: null }, runtime: null
  };
  return Persona.from(doc, { instanceId: "maren", seed: 1 });
}

// A host resolver that "commits" and reports a fact (diffs target the player, not Maren).
const hostResolve = (calls) => (attempt) => {
  calls.count++;
  return { verdict: { status: "resolved", resolutionId: attempt.attemptId + ":v" }, diffs: [], facts: ["Maren " + attempt.actionRef.actionId + "s"] };
};

(async () => {

  /* ---- tn1: pure speech is ONE call (§9.4) ---- */
  {
    let n = 0;
    const t = mockTransport((sys) => { n++; return { tone: "kind", intent: null, reply: "You keep this place well." }; });
    const p = buildPersona();
    const r = await p.runTurn("this chapel is lovely", { transport: t });
    check("tn1 completes", r.state === "COMPLETE");
    check("tn1 single call for pure speech", n === 1, "calls=" + n);
    check("tn1 reply from call 1", r.reply === "You keep this place well.");
    check("tn1 no commit, no RESOLVED in trace", r.committed === false && r.trace.indexOf("RESOLVED") === -1);
    check("tn1 tone applied", r.tone === "kind");
  }

  /* ---- tn2: I4 — the null transport runs the turn mute but alive ---- */
  {
    const p = buildPersona();
    const turnBefore = p.mind.turn;
    const r = await p.runTurn("hello?", {});   // no transport -> nullTransport
    check("tn2 no throw, completes", r.state === "COMPLETE");
    check("tn2 mute (reply null)", r.reply === null);
    check("tn2 neutral tone", r.tone === "neutral");
    check("tn2 the mind still ticked (time passed)", p.mind.turn === turnBefore + 1);
  }

  /* ---- tn3: two-call action turn, call 2 voice-only (§9.4) ---- */
  {
    const calls = { count: 0 };
    let transportCalls = 0;
    const t = mockTransport((sys) => {
      transportCalls++;
      if (sys.includes("WHAT JUST HAPPENED")) return { reply: "Then bleed." };
      return { tone: "hostile", intent: { actionId: "strike", targetIds: ["player"] }, reply: "(stale)" };
    });
    const p = buildPersona();
    const r = await p.runTurn("draw your blade", { transport: t, host: { resolve: hostResolve(calls) }, hostConfirmed: true });
    check("tn3 executed + committed", r.committed === true && r.state === "COMPLETE");
    check("tn3 two transport calls (classify + voice)", transportCalls === 2, "calls=" + transportCalls);
    check("tn3 reply is the post-commit voice, not the stale call-1 draft", r.reply === "Then bleed.");
    check("tn3 pipeline states in trace", ["RESOLVED", "EFFECTS_COMMITTED", "MIND_UPDATED", "VOICED"].every(s => r.trace.indexOf(s) !== -1));
    check("tn3 resolver ran once", calls.count === 1);
  }

  /* ---- tn4: §9.3 — an LLM-classified HOSTILE intent cannot execute ---- */
  {
    const calls = { count: 0 };
    const t = mockTransport(() => ({ tone: "hostile", intent: { actionId: "strike", targetIds: ["player"] }, reply: "x" }));
    const p = buildPersona();
    const r = await p.runTurn("good morning", { transport: t, host: { resolve: hostResolve(calls) } });
    check("tn4 hostile LLM intent -> confirmation_required", r.state === "confirmation_required");
    check("tn4 not committed, resolver never called (no blood)", r.committed === false && calls.count === 0);

    const ok = await buildPersona().runTurn("draw", { transport: t, host: { resolve: hostResolve(calls) }, hostConfirmed: true });
    check("tn4 host confirmation lets it execute", ok.committed === true);
    const fast = await buildPersona().runTurn("draw", { transport: t, host: { resolve: hostResolve({ count: 0 }) }, fastPath: true });
    check("tn4 deterministic fast-path executes at any tier", fast.committed === true);
  }

  /* ---- tn5: benign action executes without confirmation ---- */
  {
    const calls = { count: 0 };
    const t = mockTransport((sys) => sys.includes("WHAT JUST HAPPENED")
      ? { reply: "The door holds." }
      : { tone: "neutral", intent: { actionId: "bar_door", targetIds: ["oak"] }, reply: "x" });
    const p = buildPersona();
    const r = await p.runTurn("something's coming — bar the door", {
      transport: t, host: { resolve: hostResolve(calls) }, candidates: [{ id: "oak", kind: "entity", tags: ["door"] }]
    });
    check("tn5 benign action executes, no confirmation", r.committed === true && r.state === "COMPLETE");
  }

  /* ---- tn6: I2 — invented action id rejected outright ---- */
  {
    const calls = { count: 0 };
    const t = mockTransport(() => ({ tone: "demanding", intent: { actionId: "fireball", targetIds: ["player"] }, reply: "Burn!" }));
    const p = buildPersona();
    const r = await p.runTurn("cast fireball", { transport: t, host: { resolve: hostResolve(calls) } });
    check("tn6 invented action rejected", r.rejected === "invented_action" && r.intent === null);
    check("tn6 nothing executed", r.committed === false && calls.count === 0);
    check("tn6 tone still applied (bounded blast radius)", r.tone === "demanding");
  }

  /* ---- tn7: I2 — taboo-violating intent rejected outright ---- */
  {
    const calls = { count: 0 };
    const t = mockTransport(() => ({ tone: "neutral", intent: { actionId: "accept", targetIds: ["key1"] }, reply: "x" }));
    const p = buildPersona();
    const r = await p.runTurn("take this key", {
      transport: t, host: { resolve: hostResolve(calls), vocabulary: { accept: { id: "accept", risk: "benign" } } },
      candidates: [{ id: "key1", kind: "item", tags: ["key"] }]
    });
    check("tn7 taboo-violating intent rejected", r.rejected === "taboo");
    check("tn7 the forbidden act did not execute", r.committed === false && calls.count === 0);
  }

  /* ---- tn8: §9.4 idempotency — a voice failure never re-runs mechanics ---- */
  {
    const calls = { count: 0 };
    const failVoice = mockTransport((sys) => {
      if (sys.includes("WHAT JUST HAPPENED")) throw new Error("voice transport down");
      return { tone: "hostile", intent: { actionId: "strike", targetIds: ["player"] }, reply: "x" };
    });
    const p = buildPersona();
    const committed = await p.runTurn("draw", { transport: failVoice, host: { resolve: hostResolve(calls) }, hostConfirmed: true });
    check("tn8 committed despite voice failure", committed.committed === true && committed.reply === null);
    check("tn8 mechanics ran once", calls.count === 1);
    const painAfterCommit = p.mind.needs.pain, turnAfter = p.mind.turn;

    const retryReply = await p.revoice("draw", committed, mockTransport({ reply: "You'll regret that." }));
    check("tn8 voice retry produces a reply", retryReply === "You'll regret that.");
    check("tn8 retry re-ran NO mechanics (resolver still called once)", calls.count === 1);
    check("tn8 retry mutated no mind state", p.mind.needs.pain === painAfterCommit && p.mind.turn === turnAfter);
  }

  summary();
})();
