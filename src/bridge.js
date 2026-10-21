/* ============================================================================
   bridge.js — the mind-body bridge, the SINGLE derivation boundary (spec
   §10.4, §11, invariant I6).

     verdict = judge.resolve(attempt)      // mechanical only — never a mind (S5)
     diff    = host.commitAtomically(...)  // world + bodies mutate once (S5)
     stimuli = bridge.deriveStimuli(diff)  // <-- THIS: derived EXACTLY ONCE
     minds.apply(stimuli)                  // every touched mind reacts

   deriveStimuli is PURE: a committed body/world diff in, a list of typed
   psychological ops out. The pipeline (the Persona facade in S3, the Judge loop
   in S5) applies them once and marks the diff consumed, so no diff can drive a
   mind twice (I6). The Judge is quarantined and never appears here.
   ============================================================================ */
"use strict";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const SAFETY_FLOOR = 60;    // TUNING: HP < 25% floors the safety need (§11)
const FEAR_FLOOR = 60;      // TUNING: frightened → fear floor 60 (§11)
const POISON_PAIN = 15;     // TUNING: poisoned → pain + fatigue (§11)
const POISON_FATIGUE = 10;
const LOW_HP_FRACTION = 0.25;
const MAX_HARM_MAGNITUDE = 2;

// Pure. Map a committed diff to typed psychological ops. No mutation, so it is
// safe to call for inspection; the actual application + once-only guard live in
// applyDiff below.
function deriveStimuli(diff) {
  const ops = [];
  if (!diff || typeof diff !== "object") return ops;

  if (diff.kind === "damage" && diff.amount > 0) {
    const maxHp = diff.maxHp || 1;
    // pain/fear proportional to damage taken as a fraction of max HP (§11).
    const magnitude = clamp(diff.amount / maxHp, 0, MAX_HARM_MAGNITUDE);
    ops.push({ type: "stimulus", name: "harmed", magnitude, actorId: diff.actorId || null });
    ops.push({ type: "ledger", kind: "violence_received", actorId: diff.actorId || null });
    if ((diff.hpAfter / maxHp) < LOW_HP_FRACTION) ops.push({ type: "needFloor", need: "safety", floor: SAFETY_FLOOR });
    if (diff.newlyDowned) ops.push({ type: "ledger", kind: "downed", actorId: diff.actorId || null });
  }

  if (diff.kind === "heal" && diff.amount > 0) {
    ops.push({ type: "stimulus", name: "protected", magnitude: 0.5, actorId: diff.actorId || null });
  }

  for (const c of (diff.conditionsAdded || [])) {
    if (c === "frightened") ops.push({ type: "emotionFloor", emotion: "fear", floor: FEAR_FLOOR });
    if (c === "poisoned") {
      ops.push({ type: "needBump", need: "pain", amount: POISON_PAIN });
      ops.push({ type: "needBump", need: "fatigue", amount: POISON_FATIGUE });
    }
  }
  return ops;
}

// Apply derived ops to a single mind. The mind owns every number.
function applyStimuli(mind, ops) {
  for (const op of ops) {
    switch (op.type) {
      case "stimulus":   mind.applyStimulus(op.name, op.magnitude, op.actorId); break;
      case "needFloor":  mind.floorNeed(op.need, op.floor); break;
      case "needBump":   mind.bumpNeed(op.need, op.amount); break;
      case "emotionFloor": mind.floorEmotion(op.emotion, op.floor); break;
      case "ledger":     mind.flagLedgerEvent(op.kind, { actorId: op.actorId }); break;
      default: /* unknown op: ignore, never throw into the turn */ break;
    }
  }
  return ops;
}

// The once-only boundary (I6). Derives from `diff`, applies to `mind`, and
// stamps the diff so a second derivation is refused. `diff` is mutated only by
// the non-enumerable stamp — its serialized shape is unchanged.
function applyDiff(mind, diff) {
  if (diff && diff.__derived) {
    throw new Error("bridge: stimuli already derived from this diff (I6: exactly once)");
  }
  const ops = deriveStimuli(diff);
  applyStimuli(mind, ops);
  if (diff && typeof diff === "object") Object.defineProperty(diff, "__derived", { value: true, enumerable: false, configurable: false });
  return ops;
}

module.exports = { deriveStimuli, applyStimuli, applyDiff };
