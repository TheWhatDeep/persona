/* ============================================================================
   body.js — the `body` organ: a d20 stat block (spec §11, ruling #8).

   abilities (modifiers COMPUTED, never stored) · hp {current,max,temp} · ac ·
   speed · proficiency · saves · skills (values are TOTAL bonuses, #15) ·
   conditions · resources. The API mutates HP/conditions and RETURNS A DIFF; it
   never touches a mind and never adjudicates (I1). The bridge (src/bridge.js)
   derives psychological stimuli from these diffs, exactly once (I6).

   0 HP → `downed`, never dead (R4): death is an explicit host verdict.

   .pfile shape notes: ability keys are canonically lowercase ("str") and read
   case-insensitively; `saves` may be a list of proficient abilities or a map of
   total bonuses and is preserved in whichever shape it arrived; a resource
   given as a bare number is normalized to { current, max }.
   ============================================================================ */
"use strict";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const KNOWN_BODY_KEYS = new Set(["abilities", "hp", "ac", "speed", "proficiency", "saves", "skills", "conditions", "resources"]);

// Condition → capability (§9.1). Missing flags default true; multiple active
// conditions AND together (any false wins). `terminal` states do not recover.
const CAPABILITY = {
  downed:  { mayAct: false, maySpeak: true,  mayAttack: false },
  yielded: { mayAct: true,  maySpeak: true,  mayAttack: false },
  escaped: { mayAct: false, maySpeak: false, mayAttack: false, terminal: true },
  dead:    { mayAct: false, maySpeak: false, mayAttack: false, terminal: true }
};

// Conditions the validator recognizes (§12.1 "unknown conditions" is an error):
// standard d20 set + the engine's explicit states.
const KNOWN_CONDITIONS = new Set([
  "blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated",
  "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained",
  "stunned", "unconscious",
  "downed", "yielded", "escaped", "dead", "frozen"
]);

class Body {
  constructor(data) {
    data = data || {};
    this.abilities = {};
    const given = {};
    for (const k in (data.abilities || {})) given[k.toLowerCase()] = data.abilities[k];
    for (const a of ABILITIES) this.abilities[a] = given[a] != null ? given[a] : 10;
    const hp = data.hp || {};
    const max = hp.max != null ? hp.max : 1;
    this.hp = {
      max: max,
      current: hp.current != null ? clamp(hp.current, 0, max) : max,
      temp: hp.temp != null ? Math.max(0, hp.temp) : 0
    };
    this.ac = data.ac != null ? data.ac : 10;
    this.speed = data.speed != null ? data.speed : 30;
    this.proficiency = data.proficiency != null ? data.proficiency : 2;
    // proficient list ["wis","con"] or ability -> total save bonus; shape kept (I3)
    this.saves = Array.isArray(data.saves) ? data.saves.slice() : Object.assign({}, data.saves);
    this.skills = Object.assign({}, data.skills);      // skill   -> total bonus (#15)
    this.conditions = Array.isArray(data.conditions) ? data.conditions.slice() : [];
    this.resources = {};
    for (const r in (data.resources || {})) {
      const v = data.resources[r];
      this.resources[r] = typeof v === "number" ? { current: v, max: v } : JSON.parse(JSON.stringify(v));
    }
    // Preserve any namespaced/unknown body fields for lossless round-trip (I3).
    this._extra = {};
    for (const k in data) if (!KNOWN_BODY_KEYS.has(k)) this._extra[k] = JSON.parse(JSON.stringify(data[k]));
  }

  // d20 ability modifier — always computed, never stored (§11).
  modifier(ability) { return Math.floor((this.abilities[String(ability).toLowerCase()] - 10) / 2); }
  hpFraction() { return this.hp.max > 0 ? this.hp.current / this.hp.max : 0; }
  hasCondition(name) { return this.conditions.indexOf(name) !== -1; }

  // Apply damage, attributed to `attackerId`. Temp HP absorbs first. Floors at
  // 0 and sets `downed` (R4). Returns a diff for the bridge.
  applyDamage(n, type, attackerId) {
    n = Math.max(0, Math.floor(n || 0));
    const before = this.hp.current, tempBefore = this.hp.temp;
    let remaining = n;
    if (this.hp.temp > 0) { const a = Math.min(this.hp.temp, remaining); this.hp.temp -= a; remaining -= a; }
    this.hp.current = clamp(this.hp.current - remaining, 0, this.hp.max);
    const newlyDowned = before > 0 && this.hp.current === 0 && !this.hasCondition("downed");
    if (this.hp.current === 0 && !this.hasCondition("dead")) this._add("downed");
    return {
      kind: "damage", actorId: attackerId || null, amount: n, damageType: type || null,
      hpBefore: before, hpAfter: this.hp.current, maxHp: this.hp.max,
      tempAbsorbed: tempBefore - this.hp.temp, newlyDowned,
      conditionsAdded: newlyDowned ? ["downed"] : [], conditionsRemoved: []
    };
  }

  heal(n, healerId) {
    n = Math.max(0, Math.floor(n || 0));
    const before = this.hp.current;
    this.hp.current = clamp(this.hp.current + n, 0, this.hp.max);
    const removed = [];
    if (this.hp.current > 0 && this.hasCondition("downed")) { this._remove("downed"); removed.push("downed"); }
    return {
      kind: "heal", actorId: healerId || null, amount: n,
      hpBefore: before, hpAfter: this.hp.current, maxHp: this.hp.max,
      conditionsAdded: [], conditionsRemoved: removed
    };
  }

  addCondition(name, sourceId) {
    const added = this._add(name);
    return { kind: "condition", actorId: sourceId || null, conditionsAdded: added, conditionsRemoved: [] };
  }
  removeCondition(name) {
    const removed = this._remove(name);
    return { kind: "condition", actorId: null, conditionsAdded: [], conditionsRemoved: removed };
  }
  _add(name) { if (!this.hasCondition(name)) { this.conditions.push(name); return [name]; } return []; }
  _remove(name) { const i = this.conditions.indexOf(name); if (i !== -1) { this.conditions.splice(i, 1); return [name]; } return []; }

  toJSON() {
    return Object.assign({}, this._extra, {
      abilities: Object.assign({}, this.abilities),
      hp: Object.assign({}, this.hp),
      ac: this.ac, speed: this.speed, proficiency: this.proficiency,
      saves: Array.isArray(this.saves) ? this.saves.slice() : Object.assign({}, this.saves),
      skills: Object.assign({}, this.skills),
      conditions: this.conditions.slice(),
      resources: JSON.parse(JSON.stringify(this.resources))
    });
  }
}

// Combined capability over all active conditions (§9.1): start all-true, AND in
// each condition's flags. `terminal` true if any active condition is terminal.
function capabilities(body) {
  const cap = { mayAct: true, maySpeak: true, mayAttack: true, terminal: false };
  for (const cond of body.conditions) {
    const c = CAPABILITY[cond];
    if (!c) continue;
    if (c.mayAct === false) cap.mayAct = false;
    if (c.maySpeak === false) cap.maySpeak = false;
    if (c.mayAttack === false) cap.mayAttack = false;
    if (c.terminal) cap.terminal = true;
  }
  return cap;
}

function isTerminal(body) { return capabilities(body).terminal; }

module.exports = { Body, ABILITIES, CAPABILITY, KNOWN_CONDITIONS, capabilities, isTerminal };
