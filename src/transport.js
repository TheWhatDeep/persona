/* ============================================================================
   transport.js — the model seam (spec §9.6, §13; principle P4, invariant I4).

   A transport is `async (system, user, maxTokens) => string` returning exactly
   one JSON object (the legacy contract). The framework ships two:

   - nullTransport: the NORMATIVE null transport (§9.6). Every call returns
     { tone:"neutral", reply:null, intent:null }. Zero retries. With it the
     whole simulation still runs — mute, but feeling, drifting, fighting, and
     remembering deterministically (I4). Callers get a structured result, never
     an exception.

   - recordingTransport(inner): wraps any transport and appends each call's
     inputs + output to a log — the transportLog a ReplayManifest needs (§13),
     and a recorded transport for deterministic replay of a live session.
   ============================================================================ */
"use strict";

const NULL_RESPONSE = { tone: "neutral", reply: null, intent: null };

async function nullTransport(/* system, user, maxTokens */) {
  return JSON.stringify(NULL_RESPONSE);
}
// Marks the null transport so the turn machine can honor "zero retries" (§9.6).
nullTransport.isNull = true;

function recordingTransport(inner, log) {
  const record = log || [];
  const fn = async (system, user, maxTokens) => {
    const output = await inner(system, user, maxTokens);
    record.push({ system, user, maxTokens, output });
    return output;
  };
  fn.log = record;
  fn.isNull = !!inner.isNull;
  return fn;
}

// Replays a recorded transportLog in order (for manifest replay). Throws if the
// log is exhausted — a replay that diverges from its recording is a hard error.
function replayTransport(log) {
  let i = 0;
  const entries = (log || []).slice();
  const fn = async () => {
    if (i >= entries.length) throw new Error("replayTransport: transportLog exhausted (replay diverged)");
    return entries[i++].output;
  };
  fn.isReplay = true;
  return fn;
}

// Test/util: a scripted transport that routes by prompt content, returning
// caller-supplied JSON objects (stringified). Not shipped behavior — a harness.
function mockTransport(route) {
  return async (system, user, maxTokens) => {
    const obj = typeof route === "function" ? route(system, user, maxTokens) : route;
    return typeof obj === "string" ? obj : JSON.stringify(obj);
  };
}

module.exports = { nullTransport, recordingTransport, replayTransport, mockTransport, NULL_RESPONSE };
