/* ============================================================================
   tools/lib/prompt_capture.js — drive the real engine, capture its prompts
   ============================================================================

   The constraint (from the task and CLAUDE.md): do NOT modify the engine. Import
   it and drive it; if you need a prompt-capture hook, wrap the TRANSPORT.

   That is exactly what this does. We hand the engine a mock transport that:
     - records every system prompt the engine sends, tagged by kind, and
     - returns canned, valid JSON so NO paid generation ever happens.

   The engine emits one "main" call per turn (the combined classify+voice prompt),
   plus a separate fire-and-forget "topic" call, plus an optional "revoice" call.
   We classify each by a stable signature string and hand back the right shape.

   The main-turn prompt captured here is the ground-truth 1-call baseline. The
   other three benchmarked configs are DERIVED from it by tools/lib/configs.js —
   see the honesty note there.
   ============================================================================ */

"use strict";

// Stable signatures present in the engine's three prompt kinds. If the engine's
// wording changes, these throw loudly rather than mis-tagging silently.
const SIG_TOPIC = "HIERARCHICAL TOPIC TREE";
const SIG_REVOICE = "You had drafted this reply";
const SIG_MAIN = "YOUR ACTUAL CURRENT INNER STATE";

function classifyPromptKind(system) {
  const s = String(system);
  if (s.includes(SIG_TOPIC)) return "topic";
  if (s.includes(SIG_REVOICE)) return "revoice";
  if (s.includes(SIG_MAIN)) return "main";
  return "unknown";
}

// A mock transport that captures prompts and returns canned valid JSON.
// `captures` is the sink array; each entry is { kind, system, user, maxTokens }.
function makeCapturingTransport(captures, cannedReply) {
  return async function (system, user, maxTokens) {
    const kind = classifyPromptKind(system);
    captures.push({ kind, system, user, maxTokens });
    if (kind === "topic") {
      // Valid, minimal tree — prunes to empty, keeps the run light and stable.
      return '{"topics":[]}';
    }
    if (kind === "revoice") {
      return JSON.stringify({ reply: cannedReply });
    }
    // main (or unknown): the combined classify+voice contract.
    return JSON.stringify({ tone: "neutral", reply: cannedReply });
  };
}

// Run the whole scripted conversation through a fresh engine, capturing the
// per-turn main prompt paired with the engine-computed snapshot at that turn.
// Topic updates are flushed deterministically so nothing interleaves.
async function captureConversation(opts) {
  const buildMind = opts.buildMind;
  const script = opts.script;
  const cannedReply = opts.cannedReply;

  const captures = [];
  const mind = buildMind({ transport: makeCapturingTransport(captures, cannedReply) });

  const turns = [];
  for (let i = 0; i < script.length; i++) {
    const line = script[i];
    const before = captures.length;
    const out = await mind.respond(line);
    // Drain the async topic call deterministically (it also hits our transport).
    await mind.flushTopicUpdates();

    const mine = captures.slice(before);
    const main = mine.find((c) => c.kind === "main");
    if (!main) {
      throw new Error(
        "prompt_capture: no main-turn prompt captured on turn " +
          (i + 1) +
          " — the engine's prompt signature may have changed."
      );
    }
    turns.push({
      index: i,
      playerText: line,
      combinedPrompt: main.system,
      snapshot: mind.getSnapshot(),
      reply: out.reply
    });
  }

  return { turns, allCaptures: captures, mindName: mind.name };
}

module.exports = {
  makeCapturingTransport,
  captureConversation,
  classifyPromptKind,
  SIG_TOPIC,
  SIG_REVOICE,
  SIG_MAIN
};
