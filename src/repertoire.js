/* ============================================================================
   repertoire.js — the `repertoire` organ + deterministic action selection
   (spec §9.1–9.2, ruling #7/#8, invariant I7, principle P5).

   Entries are VALIDATED DATA; the AI can never invent one (I7). CoreIntents
   (hold/yield/freeze/attempt_escape) are non-authorable engine intents every
   actor possesses. chooseIntent() is pure deterministic selection — filter by
   usability, score by stance-tag alignment + situational modifiers + the mercy
   gate, break near-ties with the seeded rng. ZERO AI: the same state always
   yields the same intent. Intent = { actionId, targetIds }.
   ============================================================================ */
"use strict";

const { evalCondition, targetsSatisfy } = require("./condition.js");

// Non-authorable engine intents (§9.1). Self-targeted, free, always present.
const CORE_INTENTS = {
  hold:           { id: "hold",           core: true, kind: "core", targeting: { kind: "self", min: 0, max: 0 }, tags: ["defensive", "hold"] },
  yield:          { id: "yield",          core: true, kind: "core", targeting: { kind: "self", min: 0, max: 0 }, tags: ["submit", "defensive"] },
  freeze:         { id: "freeze",         core: true, kind: "core", targeting: { kind: "self", min: 0, max: 0 }, tags: ["freeze", "defensive"] },
  attempt_escape: { id: "attempt_escape", core: true, kind: "core", targeting: { kind: "self", min: 0, max: 0 }, tags: ["escape", "flee"] }
};

// Which tags each stance favors, and the core intent each stance falls back to.
const STANCE_TAGS = {
  fight:  ["offensive", "attack", "weapon", "aggressive"],
  flee:   ["escape", "flee", "mobility", "defensive"],
  yield:  ["submit", "defensive"],
  freeze: ["freeze", "defensive"],
  hold:   ["defensive", "hold", "utility"]
};
const STANCE_CORE = { fight: "hold", flee: "attempt_escape", yield: "yield", freeze: "freeze", hold: "hold" };

const W_STANCE = 10;          // TUNING: score per aligned tag
const LOW_HP = 0.35;          // TUNING: at/below this HP fraction, defense is favored
const DEFENSIVE_BONUS = 15;   // TUNING
const MERCY_THRESHOLD = 40;   // §9.2: moralState >= +40 will not strike the helpless
const TIE_EPS = 1e-6;

// Offensive = tagged so, kind "attack", or deals damage — via an effect or the
// .pfile entry-level `damage` dice shorthand.
function isOffensive(entry) {
  const tags = entry.tags || [];
  if (tags.indexOf("offensive") !== -1 || tags.indexOf("attack") !== -1) return true;
  if (entry.kind === "attack" || typeof entry.damage === "string") return true;
  return (entry.effects || []).some(e => e && e.type === "damage");
}
function isHelpless(target) {
  if (!target) return false;
  if (target.yielded || target.downed) return true;
  const tags = target.tags || [];
  return tags.indexOf("downed") !== -1 || tags.indexOf("yielded") !== -1;
}

class Repertoire {
  constructor(entries) {
    this.entries = Array.isArray(entries) ? entries.map(e => Object.assign({}, e)) : [];
    this.byId = {};
    for (const e of this.entries) this.byId[e.id] = e;
  }
  get(id) { return this.byId[id] || CORE_INTENTS[id] || null; }
  actionIds() { return this.entries.map(e => e.id); }

  // Enumerate candidate (entry, targetIds) pairs against the scene.
  _targetSets(entry, candidates) {
    const spec = entry.targeting || { kind: "self", min: 0, max: 0 };
    if (spec.kind === "self" || spec.max === 0) return [[]];
    const pool = (candidates || []).filter(c =>
      (!spec.kind || !c.kind || c.kind === spec.kind) &&
      (!spec.filters || spec.filters.every(f => (c.tags || []).indexOf(f) !== -1)));
    const min = spec.min != null ? spec.min : 1;
    const max = spec.max != null ? spec.max : 1;
    if (max === 1) return pool.map(c => [c.id]);        // one intent per eligible target
    if (pool.length >= min) return [pool.slice(0, max).map(c => c.id)];
    return [];
  }

  _usable(entry, targetIds, ctx) {
    const cap = ctx.capabilities || { mayAct: true, mayAttack: true, maySpeak: true, terminal: false };
    if (cap.terminal) return false;
    if (!entry.core && !cap.mayAct) return false;
    if (isOffensive(entry) && !cap.mayAttack) return false;
    if (ctx.cooldownActive && entry.id && ctx.cooldownActive(entry.id)) return false;
    if (entry.cost && ctx.resources) {
      const r = ctx.resources[entry.cost.resource];
      if (!r || r.current < (entry.cost.amount || 0)) return false;
    }
    if (!targetsSatisfy(entry.targeting, targetIds, ctx.candidates)) return false;
    const targets = (targetIds || []).map(id => (ctx.candidates || []).find(c => c.id === id)).filter(Boolean);
    const cctx = { attempt: { actionId: entry.id, targetIds }, targets, self: ctx.self, host: ctx.host };
    if (entry.requires && !evalCondition(entry.requires, cctx)) return false;
    if (entry.forbids && evalCondition(entry.forbids, cctx)) return false;
    return true;
  }

  _score(entry, targetIds, ctx) {
    const stance = ctx.stance || "hold";
    const favored = STANCE_TAGS[stance] || [];
    const tags = entry.tags || [];
    let score = tags.reduce((s, t) => s + (favored.indexOf(t) !== -1 ? W_STANCE : 0), 0);
    if (entry.core && STANCE_CORE[stance] === entry.id) score += W_STANCE; // the stance's fallback intent

    // Situational: low HP favors defensive/escape.
    const hpFrac = ctx.self && ctx.self.body ? ctx.self.body.hpFraction() : 1;
    if (hpFrac <= LOW_HP && (tags.indexOf("defensive") !== -1 || tags.indexOf("escape") !== -1)) score += DEFENSIVE_BONUS;

    return score;
  }

  // The mercy gate (§9.2): moralState >= +40 will not strike a downed/yielding
  // target. Returns true if this intent is FORBIDDEN by mercy.
  _mercyForbids(entry, targetIds, ctx) {
    if (!isOffensive(entry)) return false;
    const moral = ctx.self && ctx.self.mind ? ctx.self.mind.moralState : 0;
    if (moral < MERCY_THRESHOLD) return false;
    return (targetIds || []).some(id => isHelpless((ctx.candidates || []).find(c => c.id === id)));
  }

  // Deterministic pick. ctx: { stance, self:{body,mind}, candidates, host,
  // capabilities, cooldownActive, resources, rng }. Returns { actionId,
  // targetIds } — always at least a CoreIntent.
  chooseIntent(ctx) {
    ctx = ctx || {};
    const rng = ctx.rng || Math.random;
    const pool = this.entries.concat(Object.keys(CORE_INTENTS).map(k => CORE_INTENTS[k]));
    const scored = [];
    for (const entry of pool) {
      for (const targetIds of this._targetSets(entry, ctx.candidates)) {
        if (!this._usable(entry, targetIds, ctx)) continue;
        if (this._mercyForbids(entry, targetIds, ctx)) continue;   // spare the helpless
        scored.push({ actionId: entry.id, targetIds, score: this._score(entry, targetIds, ctx) });
      }
    }
    if (!scored.length) return { actionId: "hold", targetIds: [] };
    let best = -Infinity;
    for (const s of scored) if (s.score > best) best = s.score;
    const ties = scored.filter(s => s.score >= best - TIE_EPS);
    const pick = ties.length === 1 ? ties[0] : ties[Math.floor(rng() * ties.length) % ties.length];
    return { actionId: pick.actionId, targetIds: pick.targetIds };
  }
}

module.exports = { Repertoire, CORE_INTENTS, STANCE_TAGS, isOffensive, isHelpless, MERCY_THRESHOLD };
