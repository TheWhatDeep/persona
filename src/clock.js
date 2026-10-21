/* ============================================================================
   clock.js — the four clock domains (spec §8, ruling #17).

     PersonaClock { turn, round, elapsedHours, sessionId }
     Expiry = { clock:"turn"|"round"|"hours", at:number } | { clock:"session", sessionId }

   turn (one conversational exchange) · round (one combat beat) · hours
   (fictional wall-clock, moved only by advanceTime) · session (host-scoped).
   Never conflated. The engine never reads Date.now(); elapsed time is always an
   explicit, replay-recorded input.

   Note on session Expiry: §8 sketches it as `{clock:"session"}`. To make expiry
   self-contained and replayable, a session-clocked Expiry captures the
   sessionId it was created under, so isLive can decide without external state.
   ============================================================================ */
"use strict";

const DOMAINS = ["turn", "round", "hours", "session"];

function newClock(init) {
  init = init || {};
  return {
    turn: init.turn != null ? init.turn : 0,
    round: init.round != null ? init.round : 0,
    elapsedHours: init.elapsedHours != null ? init.elapsedHours : 0,
    sessionId: init.sessionId != null ? init.sessionId : "session-1"
  };
}

// Increment a discrete domain (turn or round) by n (default 1) → new clock.
function tickClock(clock, domain, n) {
  const step = n != null ? n : 1;
  if (domain !== "turn" && domain !== "round") throw new Error("tickClock: turn|round only");
  const next = Object.assign({}, clock);
  next[domain] = clock[domain] + step;
  return next;
}

// Advance fictional wall-clock. Finite, non-negative only (§7.4) → new clock.
function advanceHours(clock, hours) {
  if (!Number.isFinite(hours) || hours < 0) throw new Error("advanceHours: finite non-negative required");
  return Object.assign({}, clock, { elapsedHours: clock.elapsedHours + hours });
}

// Begin a new host-scoped session → new clock (round resets; turn/hours persist
// as fictional continuity, host may override).
function startSession(clock, sessionId) {
  return Object.assign({}, clock, { sessionId: String(sessionId), round: 0 });
}

// Construct an absolute Expiry from a duration `n` in the given domain, anchored
// to the current clock.
function expiryIn(clock, domain, n) {
  switch (domain) {
    case "turn":  return { clock: "turn",  at: clock.turn + n };
    case "round": return { clock: "round", at: clock.round + n };
    case "hours": return { clock: "hours", at: clock.elapsedHours + n };
    case "session": return { clock: "session", sessionId: clock.sessionId };
    default: throw new Error("expiryIn: unknown clock domain " + domain);
  }
}

// Is a duration-bearing thing still live under the current clock?
function isLive(expiry, clock) {
  if (!expiry || typeof expiry !== "object") return true; // no expiry = permanent
  switch (expiry.clock) {
    case "turn":  return clock.turn < expiry.at;
    case "round": return clock.round < expiry.at;
    case "hours": return clock.elapsedHours < expiry.at;
    case "session": return clock.sessionId === expiry.sessionId;
    default: return true;
  }
}
function isExpired(expiry, clock) { return !isLive(expiry, clock); }

module.exports = {
  DOMAINS, newClock, tickClock, advanceHours, startSession, expiryIn, isLive, isExpired
};
