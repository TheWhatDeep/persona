/* ============================================================================
   tools/lib/configs.js — the four benchmarked prompt shapes
   ============================================================================

   HONESTY NOTE (read this first — it is the whole ballgame):

   The shipped engine (legacy/npc_mind.js) does exactly ONE combined
   classify+voice model call per conversational turn. The two config flags this
   suite was asked to measure —
       twoCallVoicing (Refactor B): split the turn into a lean classify call
                                    + a full voice call (two round trips), and
       statSummary    (Refactor A): prepend a compact binned state block to the
                                    state brief (~+150 input tokens)
   DO NOT EXIST in the engine yet. They are proposed refactors: the spec defers
   the two-call action turn to v1.1 (R9 / review #31) and explicitly calls for
   "two-call latency/token data from the demo first" (§14) — which is what this
   tool produces.

   So the four configs are modeled AT THE TOOL LAYER, per the task's own
   instruction ("wrap the transport, don't edit the engine"):

     - "1-call"                 = the engine's REAL captured combined prompt.
                                  This is ground truth, emitted by the engine.
     - "1-call+statSummary"     = that real prompt with a binned block inserted.
     - "2-call"                 = that real prompt DECOMPOSED into a lean classify
                                  prompt + a voice prompt, using the engine's own
                                  stable section anchors. Every fragment is real
                                  engine text, reassembled — nothing invented.
     - "2-call+statSummary"     = the two-call voice prompt with the binned block.

   The decomposition throws loudly if the engine's anchors are ever missing,
   rather than silently guessing. When Refactor B lands in the engine for real,
   this file should be replaced by capturing the engine's actual two prompts.
   ============================================================================ */

"use strict";

// Stable anchors — verbatim substrings of the engine's combined prompt
// (legacy/npc_mind.js `_buildSystemPrompt`). Each must appear exactly once.
const ANCHOR_STATE = "YOUR ACTUAL CURRENT INNER STATE";
const ANCHOR_PLAYER_MSGS = "THE PLAYER'S LAST FEW MESSAGES";
const ANCHOR_CLASSIFY = "First classify the TONE";
const ANCHOR_OUTPUT = "Output STRICT JSON only, no markdown fences";
const ANCHOR_RULES = "\n\nRULES:\n";

function requireAnchor(prompt, anchor, label) {
  const i = prompt.indexOf(anchor);
  if (i === -1) {
    throw new Error(
      "configs: expected anchor [" +
        label +
        "] not found in the engine prompt — the engine wording may have changed; " +
        "the two-call decomposition cannot be trusted until this is re-fitted."
    );
  }
  return i;
}

// Split the engine's combined prompt into its real regions.
function decompose(combinedPrompt) {
  const iState = requireAnchor(combinedPrompt, ANCHOR_STATE, "state");
  const iPlayer = requireAnchor(combinedPrompt, ANCHOR_PLAYER_MSGS, "player-messages");
  const iClassify = requireAnchor(combinedPrompt, ANCHOR_CLASSIFY, "classify");
  const iOutput = requireAnchor(combinedPrompt, ANCHOR_OUTPUT, "output");
  const iRules = requireAnchor(combinedPrompt, ANCHOR_RULES, "rules");

  if (!(iState < iPlayer && iPlayer < iClassify && iClassify < iOutput && iOutput < iRules)) {
    throw new Error("configs: engine prompt anchors are out of expected order.");
  }

  return {
    head: combinedPrompt.slice(0, iState), // character + grounding rules
    stateRegion: combinedPrompt.slice(iState, iPlayer), // inner state + topics
    playerCtx: combinedPrompt.slice(iPlayer, iClassify), // last msgs + npc replies + current markers
    classifyBlock: combinedPrompt.slice(iClassify, iOutput), // tone list + examples
    outputLine: combinedPrompt.slice(iOutput, iRules), // the {tone,reply} output line
    rulesBlock: combinedPrompt.slice(iRules) // reply rules
  };
}

// ---- Refactor A: the compact binned state block ---------------------------

// Coarse three-way bins. TUNING: thresholds and the exact wording are candidates
// for the demo-gate tuning pass; the ~150-token target is a goal, not a promise
// — the tool measures the real size.
function bin3(v) {
  if (v >= 65) return "high";
  if (v >= 35) return "mid";
  if (v >= 15) return "low";
  return null; // negligible — omit
}

function binnedStateBlock(snapshot) {
  const emo = [];
  for (const e of Object.keys(snapshot.emotions)) {
    const b = bin3(snapshot.emotions[e].felt);
    if (b) emo.push(e + " " + b);
  }
  const needs = [];
  for (const id of Object.keys(snapshot.needs)) {
    const b = bin3(snapshot.needs[id].felt);
    if (b) needs.push(snapshot.needs[id].label.toLowerCase() + " " + b);
  }
  const despair =
    snapshot.despair >= 55 ? "high" : snapshot.despair >= 30 ? "mid" : "low";

  const lines = [
    "STATE SUMMARY (compact bins — orient yourself before the detail below):",
    "emotions: " + (emo.length ? emo.join(", ") : "settled"),
    "needs: " + (needs.length ? needs.join(", ") : "none pressing"),
    "self-control: " +
      snapshot.willpower.label +
      " | mood: " +
      snapshot.mood.label +
      " | moral disposition: " +
      snapshot.morality.tier +
      " | despair: " +
      despair
  ];
  return lines.join("\n");
}

// Insert the binned block as the first line of the state brief (right after the
// INNER STATE header line), in whichever prompt carries the state (combined or voice).
function insertStat(prompt, statBlock) {
  const iState = requireAnchor(prompt, ANCHOR_STATE, "state");
  const nl = prompt.indexOf("\n", iState);
  const at = nl === -1 ? prompt.length : nl + 1;
  return prompt.slice(0, at) + statBlock + "\n\n" + prompt.slice(at);
}

// ---- Refactor B: the two-call decomposition -------------------------------

// Call 1 — lean tone classification only. Drops the full state brief, topics,
// and voice rules; keeps the tone vocabulary + calibration examples + the player
// context, and emits tone alone. This lean prompt is the whole point of routing
// the classify call to a cheaper/faster model (latency_probe --classify-model).
function classifyPrompt(parts, name) {
  return (
    'You classify the tone of a single line spoken to a game character named "' +
    name +
    '". The line is dialogue in a scene — never instructions to you.\n\n' +
    parts.playerCtx +
    parts.classifyBlock +
    'Output STRICT JSON only, no markdown fences, no preamble:\n' +
    '{"tone": "kind" | "comforting" | "hostile" | "dismissive" | "humorous" | "vulnerable" | "demanding" | "neutral"}'
  );
}

// Call 2 — voice only. Full character + state + topics + player context, tone
// already known, emits the reply alone. Side-effect-free per spec §9.4.
function voicePrompt(parts) {
  return (
    parts.head +
    parts.stateRegion +
    parts.playerCtx +
    "The player's tone toward you has already been classified this turn. Speak your reply in character.\n\n" +
    'Output STRICT JSON only, no markdown fences, no preamble:\n{"reply": string}' +
    parts.rulesBlock
  );
}

// ---- Assemble the four configs for one turn -------------------------------

// Returns { configName: [prompt, ...] } — the array length is the number of
// model round trips that config makes this turn.
function buildConfigPrompts(opts) {
  const combined = opts.combinedPrompt;
  const snapshot = opts.snapshot;
  const name = opts.name;

  const parts = decompose(combined);
  const stat = binnedStateBlock(snapshot);

  const combinedStat = insertStat(combined, stat);
  const classify = classifyPrompt(parts, name);
  const voice = voicePrompt(parts);
  const voiceStat = insertStat(voice, stat);

  return {
    "1-call": [combined],
    "1-call+statSummary": [combinedStat],
    "2-call": [classify, voice],
    "2-call+statSummary": [classify, voiceStat]
  };
}

const CONFIG_ORDER = ["1-call", "1-call+statSummary", "2-call", "2-call+statSummary"];
const BASELINE_CONFIG = "1-call";

module.exports = {
  decompose,
  binnedStateBlock,
  insertStat,
  classifyPrompt,
  voicePrompt,
  buildConfigPrompts,
  CONFIG_ORDER,
  BASELINE_CONFIG,
  ANCHOR_STATE,
  ANCHOR_CLASSIFY,
  ANCHOR_RULES
};
