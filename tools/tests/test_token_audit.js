/* ============================================================================
   tools/tests/test_token_audit.js — validates audit LOGIC with a stub counter
   ============================================================================

   No keys, no network, no optional deps. A deterministic char-length stub
   counter stands in for a real tokenizer so we can assert the invariants the
   config comparison depends on:

     - the 2-call config produces MORE input tokens than 1-call
     - statSummary ADDS tokens (both on 1-call and 2-call)
     - output tokens are ~FLAT across configs (counted once)
     - a missing-key / unavailable provider is SKIPPED, not crashed
     - the two-call decomposition actually splits into two round trips

   Run: node tools/tests/test_token_audit.js
   ============================================================================ */

"use strict";

const path = require("path");
const { runAudit } = require(path.join(__dirname, "..", "token_audit.js"));
const { makeStubCounter } = require(path.join(__dirname, "..", "lib", "counters.js"));
const script = require(path.join(__dirname, "..", "lib", "script.js"));
const configs = require(path.join(__dirname, "..", "lib", "configs.js"));

let passed = 0,
  failed = 0;

function ok(name, cond) {
  if (cond) {
    passed++;
    console.log("PASS  " + name);
  } else {
    failed++;
    console.log("FAIL  " + name);
  }
}

async function main() {
  // A real counter (stub) plus a deliberately-unavailable one to prove the
  // skip path does not crash.
  const stub = makeStubCounter({ family: "stub" });
  const missing = { family: "gemini", model: "gemini-x", available: false, reason: "GEMINI_API_KEY not set" };

  const result = await runAudit({
    buildMind: script.buildMind,
    script: script.SCRIPT,
    cannedReply: script.CANNED_REPLY,
    counters: [stub, missing]
  });

  const c = (name) => result.perConfig[name].counters.stub.inputTokens;

  // t1: run completed with the expected turn count.
  ok("t1 ran all scripted turns", result.turns === script.SCRIPT.length);

  // t2: baseline exists and is positive.
  ok("t2 1-call baseline input > 0", c("1-call") > 0);

  // t3: 2-call input tokens exceed 1-call (two round trips, repeated headers).
  ok("t3 2-call input > 1-call input", c("2-call") > c("1-call"));

  // t4: statSummary adds tokens on the 1-call config.
  ok("t4 statSummary adds tokens (1-call)", c("1-call+statSummary") > c("1-call"));

  // t5: statSummary adds tokens on the 2-call config.
  ok("t5 statSummary adds tokens (2-call)", c("2-call+statSummary") > c("2-call"));

  // t6: output tokens flat across configs (counted once, single value).
  const out = result.output.counters.stub.outputTokens;
  ok("t6 output token count present and > 0", out > 0);
  ok(
    "t6b output is config-independent (single counted value)",
    typeof out === "number" && result.output.note.indexOf("once") !== -1
  );

  // t7: 1-call and 1-call+statSummary make exactly one round trip; 2-call makes two.
  ok("t7 1-call is one round trip/turn", result.perConfig["1-call"].calls === result.turns);
  ok("t7b 2-call is two round trips/turn", result.perConfig["2-call"].calls === result.turns * 2);

  // t8: the unavailable provider was skipped, not crashed, and recorded.
  ok(
    "t8 missing-key provider skipped (recorded, no crash)",
    result.skipped.length === 1 && result.skipped[0].family === "gemini"
  );
  ok("t8b unavailable provider absent from token columns", !("gemini" in result.perConfig["1-call"].counters));

  // t9: ratios computed against the baseline (1-call ratio == 1.000).
  ok("t9 baseline ratio is 1", Math.abs(result.perConfig["1-call"].counters.stub.ratio - 1) < 1e-9);
  ok("t9b 2-call ratio > 1", result.perConfig["2-call"].counters.stub.ratio > 1);

  // t10: statSummary block is real content derived from a snapshot (not empty),
  //      and the two-call decomposition yields two distinct non-empty prompts.
  const cap = await require(path.join(__dirname, "..", "lib", "prompt_capture.js")).captureConversation({
    buildMind: script.buildMind,
    script: script.SCRIPT.slice(0, 1),
    cannedReply: script.CANNED_REPLY
  });
  const built = configs.buildConfigPrompts({
    combinedPrompt: cap.turns[0].combinedPrompt,
    snapshot: cap.turns[0].snapshot,
    name: cap.mindName
  });
  ok("t10 2-call yields exactly two prompts", built["2-call"].length === 2);
  ok(
    "t10b classify prompt is leaner than voice prompt",
    built["2-call"][0].length < built["2-call"][1].length
  );
  const stat = configs.binnedStateBlock(cap.turns[0].snapshot);
  ok("t10c binned state block is non-empty", typeof stat === "string" && stat.length > 20);

  console.log("");
  console.log(passed + " passed, " + failed + " failed");
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error("test_token_audit crashed:", e && e.stack ? e.stack : e);
  process.exit(1);
});
