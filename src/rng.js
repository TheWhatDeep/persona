/* ============================================================================
   rng.js — a serializable deterministic PRNG (spec §12.3, §13; P4).

   The framework ships the pieces for replay (I5); a serializable rng stream is
   one of them. mulberry32: 32-bit state, fast, good enough for game rolls, and
   trivially serialized as { algorithm, state }. The generator is a plain
   function () => [0,1) so it drops straight into the mind's `rng` seam and the
   Judge's rolls; `.toJSON()` / restoreRng round-trip the stream exactly.
   ============================================================================ */
"use strict";

const ALGORITHM = "mulberry32";

// makeRng(seed) → callable f(): number in [0,1). State advances on each call;
// f.state reads the current state; f.toJSON() serializes it. Constructing does
// NOT advance, so restoreRng(f.toJSON()) reproduces the exact continuation.
function makeRng(seed) {
  let state = (seed >>> 0);
  const f = function () {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.toJSON = () => ({ algorithm: ALGORITHM, state: state >>> 0 });
  Object.defineProperty(f, "state", { get: () => state >>> 0 });
  return f;
}

// Restore a stream from its serialized form. Unknown algorithms fail closed
// (a foreign rng stream cannot be silently reinterpreted — that would break
// mechanical determinism, I5).
function restoreRng(obj) {
  if (!obj || obj.algorithm !== ALGORITHM || !Number.isFinite(obj.state)) {
    throw new Error("restoreRng: unsupported rng serialization: " + JSON.stringify(obj));
  }
  return makeRng(obj.state);
}

function isSerializableRng(fn) { return !!fn && typeof fn.toJSON === "function"; }

module.exports = { ALGORITHM, makeRng, restoreRng, isSerializableRng };
