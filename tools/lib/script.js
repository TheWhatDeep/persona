/* ============================================================================
   tools/lib/script.js — the fixed scripted conversation + a mind factory
   ============================================================================

   A realistic ~10-turn exchange with Maren, the caretaker of the Broken Chapel
   (the demo-gate character, spec §16). The engine only ever classifies tone and
   voices a reply, so "action-ish" lines are just player utterances phrased as
   stage business — they exercise the same prompt shape a real action turn would.

   Everything here is deterministic: a seeded RNG makes rollEvents() reproducible,
   so the captured prompts are identical run to run. No AI, no network, no clock.
   ============================================================================ */

"use strict";

const path = require("path");
const { NPCMind } = require(path.join(__dirname, "..", "..", "legacy", "npc_mind.js"));

// mulberry32 — a tiny seeded PRNG so captures are byte-for-byte reproducible.
// The engine takes rng as an injectable seam (P4); we use it here, we do not
// touch the engine.
function seededRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The scripted conversation: mix of speech and two action-ish lines (4, 7).
const SCRIPT = [
  "Hello? Is anyone in here? I saw the lamp from the road and came up.",
  "This chapel is beautiful, even broken like this. Do you keep it all yourself?",
  "You look worn through. When did you last eat something proper?",
  "*I set my travel-bread and a waterskin down on the altar step.*",
  "I don't mean to pry. I lost someone too, a while back — I know the shape of it.",
  "There are men on the road behind me. They may come this way before morning.",
  "We should bar the door. *I move to push the heavy beam across the frame.*",
  "Stop being so stubborn and just tell me what it is you're afraid of.",
  "I'm not leaving you to face them alone. You have my word on that.",
  "Rest now. I'll take the first watch and wake you if anything stirs."
];

// A fixed, valid canned reply used by the mock transport as the output
// stand-in. Realistic length (~2 sentences) so the output-token proxy is not
// absurdly small. This is NOT model output — it is a constant.
const CANNED_REPLY =
  "The lamp, aye — I keep it lit out of habit more than hope. Few enough travelers stop here now; " +
  "most give the old place a wide berth, and most nights I can't say I blame them.";

// Maren's authored brief. Kept modest but representative of a real persona
// section (spec §6, hybrid disclosure — no secret contents in the prompt).
const MAREN_PERSONA =
  "You are Maren, caretaker of the Broken Chapel — a half-ruined shrine at the edge of a burned " +
  "village. You are in your fifties, plain-spoken, guarded with strangers but not cruel. You have " +
  "tended this place alone since the massacre took everyone you loved; you do not speak of it to " +
  "outsiders. You are proud, tired, and slow to trust, but a genuine kindness can still reach you. " +
  "You keep a strongbox you will not discuss and a door you would rather keep barred. Speak in short, " +
  "weathered sentences.";

// Factory: build a fresh Maren mind with an injected transport (and any
// overrides). Seeded rng + fixed config => deterministic captures.
function buildMind(overrides) {
  overrides = overrides || {};
  return new NPCMind(
    Object.assign(
      {
        name: "Maren",
        persona: MAREN_PERSONA,
        personality: { O: 0.5, C: 0.7, E: 0.35, A: 0.55, N: 0.55 },
        moralCharacter: 20,
        rng: seededRng(0x9e3779b9),
        // revoiceOnEvent stays OFF so the per-turn capture is a single clean
        // main call; the two-call config is modeled by the tool, not by this flag.
        revoiceOnEvent: false
      },
      overrides
    )
  );
}

module.exports = { SCRIPT, CANNED_REPLY, MAREN_PERSONA, buildMind, seededRng };
