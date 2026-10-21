/* ============================================================================
   turn.js — the two-call turn state machine (spec §9.3–9.6; invariants I2, I4).

     RECEIVED → CLASSIFIED → INTENT_VALIDATED → RESOLVED → EFFECTS_COMMITTED
             → MIND_UPDATED → VOICED → COMPLETE

   Call 1 classifies {tone, intent, reply}. The engine validates the intent
   against the repertoire (invented ids rejected — I7) and the taboos
   (taboo-violating intents rejected outright — I2), then applies risk-tiered
   authorization (§9.3): an LLM-classified HOSTILE-tier intent cannot execute —
   it returns `confirmation_required` unless a deterministic fast-path or host
   confirmation is present. Mechanics run through the host's resolver (D4 — one
   judge per world); the committed diffs drive the mind through the bridge,
   exactly once (I6). Call 2 is voice-only and side-effect-free; a voice failure
   returns the committed outcome and NEVER re-runs classification/resolution
   (idempotent). Pure-speech turns skip commit and stay one call.

   Blast radius, stated honestly (I2): one wrong tone's deltas; one bad sentence
   (output-guarded upstream); one misclassified BENIGN action (executes,
   reversible by tier design). A misclassified HOSTILE action does NOT execute
   from classification alone. Invented ids and taboo violations are rejected.
   ============================================================================ */
"use strict";

const { TONES } = require("./mind.js");
const { evalCondition } = require("./condition.js");
const { isOffensive } = require("./repertoire.js");
const { applyDiff } = require("./bridge.js");
const { nullTransport } = require("./transport.js");
const { buildClassifyPrompt, buildVoicePrompt } = require("./prompt.js");

function parseJSON(raw) {
  const s = String(raw).replace(/```json|```/g, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a === -1 || b === -1 || b <= a) throw new Error("no JSON object");
  return JSON.parse(s.slice(a, b + 1));
}
const validTone = (t) => (TONES[t] ? t : "neutral");

function normalizeIntent(intent) {
  if (!intent || typeof intent !== "object") return null;
  if (typeof intent.actionId !== "string") return null;
  const targetIds = Array.isArray(intent.targetIds) ? intent.targetIds.filter(x => typeof x === "string") : [];
  return { actionId: intent.actionId, targetIds };
}

function resolveActionDef(persona, actionId, opts) {
  const a = persona._repertoire ? persona._repertoire.get(actionId) : null;   // incl. CoreIntents
  if (a) return a;
  const host = opts.host && opts.host.vocabulary && opts.host.vocabulary[actionId];
  return host || null;
}

// I2: an intent whose normalized authoritative form matches any taboo restrict
// is rejected outright — evaluated against the attempt, never model text (§6.1).
function violatesTaboo(persona, intent, opts) {
  const taboos = (persona.sheet && persona.sheet.taboos) || [];
  const targets = (intent.targetIds || []).map(id => (opts.candidates || []).find(c => c.id === id) || { id });
  const ctx = { attempt: { actionId: intent.actionId, targetIds: intent.targetIds }, targets, self: { body: persona.body }, host: opts.host };
  return taboos.some(t => t.restrict && evalCondition(t.restrict, ctx));
}

function validateIntent(persona, intent, opts) {
  const action = resolveActionDef(persona, intent.actionId, opts);
  if (!action) return { ok: false, reason: "invented_action" };        // I7
  if (violatesTaboo(persona, intent, opts)) return { ok: false, reason: "taboo" };
  return { ok: true, action };
}

// §9.3 risk tier. Explicit action.risk / host risk tag wins; otherwise anything
// offensive defaults hostile so "good morning" can never draw blood.
function actionRisk(action, intent, opts) {
  if (action && action.risk) return action.risk;
  if (opts.host && opts.host.risk && opts.host.risk[intent.actionId]) return opts.host.risk[intent.actionId];
  return action && isOffensive(action) ? "hostile" : "benign";
}

async function voice(persona, input, facts, transport, opts, policy) {
  try {
    const parsed = parseJSON(await transport(buildVoicePrompt(persona, input, facts, opts), input, opts.maxTokens || 300));
    if (typeof parsed.reply === "string" && parsed.reply.trim()) return parsed.reply.trim();
  } catch (e) { /* fall through to the deterministic fallback */ }
  return policy.templatedFallback ? (facts && facts.length ? facts.join("; ") : null) : null;
}

// The turn. opts: { transport, host, audience, policy, fastPath, hostConfirmed,
// candidates, turnId, maxTokens }. host.resolve(attempt) -> {verdict,diffs,facts}.
async function runTurn(persona, input, opts) {
  opts = opts || {};
  const transport = opts.transport || nullTransport;
  const policy = opts.policy || {};
  const turnId = opts.turnId || ("turn-" + (persona._turnSeq = (persona._turnSeq || 0) + 1));
  const trace = ["RECEIVED"];
  input = String(input == null ? "" : input);

  persona.mind._rememberPlayer(input);
  persona.mind.tick();                          // time passes even if the model is mute (I4)

  // ---- CALL 1: classify ----
  let tone = "neutral", intentRaw = null, provisionalReply = null;
  try {
    const parsed = parseJSON(await transport(buildClassifyPrompt(persona, input, opts), input, opts.maxTokens || 300));
    tone = validTone(parsed.tone);
    intentRaw = normalizeIntent(parsed.intent);
    provisionalReply = (typeof parsed.reply === "string" && parsed.reply.trim()) ? parsed.reply.trim() : null;
  } catch (e) { /* mute/garbled: neutral, no intent, no reply — never throws (I4) */ }
  trace.push("CLASSIFIED");

  // ---- INTENT_VALIDATED ----
  let intent = null, action = null, rejected = null;
  if (intentRaw) {
    trace.push("INTENT_VALIDATED");
    const v = validateIntent(persona, intentRaw, opts);
    if (!v.ok) rejected = v.reason;             // I2: invented / taboo rejected outright
    else { intent = intentRaw; action = v.action; }
  }

  // ---- §9.3 risk-tiered authorization ----
  if (intent) {
    const risk = actionRisk(action, intent, opts);
    const gated = risk === "hostile" && !opts.fastPath && !opts.hostConfirmed && policy.hostileConfirm !== false;
    if (gated) {
      persona.mind.applyTone(tone);             // tone deltas still land (bounded, I2); the ACT does not
      return finish(persona, { turnId, state: "confirmation_required", trace, tone, intent: intentRaw,
        action: intent.actionId, rejected: null, verdict: null, facts: [], committed: false, reply: null });
    }
  }

  // The AI's tone classification drives mind deltas — the one wrong tone (I2).
  persona.mind.applyTone(tone);

  // ---- RESOLVED + EFFECTS_COMMITTED (executable, non-speech intent only) ----
  let verdict = null, facts = [], diffs = [], committed = false;
  const executable = intent && opts.host && typeof opts.host.resolve === "function";
  if (executable) {
    const attempt = { attemptId: turnId + ":" + intent.actionId, actorId: persona.instanceId,
      actionRef: { registry: "persona", actionId: intent.actionId, revision: 1 }, targetIds: intent.targetIds };
    const res = opts.host.resolve(attempt) || {};
    verdict = res.verdict || null; diffs = res.diffs || []; facts = res.facts || [];
    committed = verdict ? verdict.status === "resolved" : diffs.length > 0;
    trace.push("RESOLVED", "EFFECTS_COMMITTED");
    for (const d of diffs) if (d.targetId === persona.instanceId) applyDiff(persona.mind, d); // bridge, once (I6)
    trace.push("MIND_UPDATED");
  } else {
    trace.push("MIND_UPDATED");
  }

  // ---- VOICED ----
  let reply;
  if (committed) reply = await voice(persona, input, facts, transport, opts, policy); // call 2, side-effect-free
  else reply = provisionalReply;                                                       // pure speech: one call
  trace.push("VOICED", "COMPLETE");
  if (typeof reply === "string") persona.mind._rememberNpc(reply);

  return finish(persona, { turnId, resolutionId: verdict ? verdict.resolutionId : null,
    state: "COMPLETE", trace, tone, intent, rejected, verdict, facts, committed, reply });
}

function finish(persona, result) {
  result.snapshot = persona.mind.getSnapshot();
  return result;
}

// Voice-only retry (§9.4): re-voice a committed turn WITHOUT re-running any
// classification, resolution, event, or stimulus. Pure — touches no mind state.
async function revoice(persona, input, committed, transport, opts) {
  opts = opts || {};
  return voice(persona, input, (committed && committed.facts) || [], transport || nullTransport, opts, opts.policy || {});
}

module.exports = { runTurn, revoice, validateIntent, actionRisk, normalizeIntent };
