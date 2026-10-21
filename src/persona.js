/* ============================================================================
   src/persona.js — the Persona facade (D1, D2, §5, §12.3, I3)
   ============================================================================

   One portable document, four organs, one runtime envelope:

       sheet   — identity and narrative constraint      (data, S1)
       mind    — the psychology (src/mind.js, D1)        (wrapped here, §15)
       body    — d20 stat block                         (live Body, S3)
       repertoire — actions/spells                      (data in S1; logic in S4)
       runtime — null = template, populated = snapshot   (§12.3)

   S1: load, validate, identify, trust-gate, serialize, round-trip.
   S2: own the runtime envelope — clock, per-entry cooldowns, active effects
       with typed Expiry, per-audience disclosures, serialized rng — and
       advanceTime(hours): drift the mind + advance the fictional clock + expire
       hour/session-clocked windows (§7.4, §8). An instantiated persona always
       carries a populated envelope; `runtime: null` marks a template on disk.
   S3: the body organ is a live Body; body actions route through the bridge,
       which derives stimuli from the diff exactly once (I6). The mind organ is
       src/mind.js (D1 rename); advanceTime settles relationships to anchors.
   S4: deterministic selection — combatStance from mind state (+ the body's
       missing-HP fraction) and chooseIntent over the repertoire + CoreIntents
       (§9.1–9.2, P5). Zero AI.
   S5: the Judge is NOT here (one judge per world) — see src/judge.js and the
       headless src/encounter.js.
   S6: runTurn() drives the §9.4 state machine (risk-tiered authorization,
       two-call idempotency, intent validation, per-audience disclosure);
       revoice() retries voice only. `respond()` remains the direct legacy
       mind delegate (pre-S6 callers); new hosts use runTurn().

   I3 — semantically lossless round-trip. Two guarantees implemented here:
     1. Every organ survives serialize -> deserialize.
     2. NAMESPACED unknown fields are preserved verbatim; bare unknown fields are
        dropped with a warning (they cannot be attributed to anyone). "Namespaced"
        means a key containing a dot ("vendor.thing") or prefixed "x-".
   ============================================================================ */

"use strict";

const fs = require("fs");

const { CODES, WARNINGS, ptr, Findings, PersonaValidationError } = require("./errors.js");
const fmt = require("./format.js");
const limits = require("./limits.js");
const { validate } = require("./validate.js");
const { newClock, advanceHours, startSession, tickClock, isLive } = require("./clock.js");
const { makeRng, restoreRng, isSerializableRng } = require("./rng.js");
const { Mind } = require("./mind.js");
const { Body, capabilities } = require("./body.js");
const { applyDiff } = require("./bridge.js");
const { Repertoire } = require("./repertoire.js");
const { runTurn, revoice } = require("./turn.js");

// Keys the schema knows about at the top level (§12.3).
const KNOWN_TOP_LEVEL = [
  "format", "ruleset", "meta", "identity", "requires",
  "sheet", "body", "repertoire", "mind", "runtime"
];

function isNamespacedKey(key) {
  return key.indexOf(".") !== -1 || key.slice(0, 2) === "x-";
}

function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

// Collect namespaced unknown fields for preservation (I3).
function collectExtensions(obj, findings, pointerPath) {
  const ext = {};
  if (!obj || typeof obj !== "object") return ext;
  for (const k of Object.keys(obj)) {
    if (KNOWN_TOP_LEVEL.indexOf(k) !== -1) continue;
    if (isNamespacedKey(k)) {
      ext[k] = deepClone(obj[k]);
      findings.warn(
        WARNINGS.UNKNOWN_FIELD_PRESERVED,
        ptr(k),
        'Unknown namespaced field "' + k + '" preserved verbatim on round-trip (I3).'
      );
    } else {
      findings.warn(
        WARNINGS.UNKNOWN_FIELD_DROPPED,
        ptr(k),
        'Unknown un-namespaced field "' + k + '" dropped. Namespace it ("vendor.' + k + '") to preserve it (I3).'
      );
    }
  }
  return ext;
}

/* -------------------------------------------------------------------------- */
/* instanceId minting                                                          */
/* -------------------------------------------------------------------------- */
// Deterministic-friendly: an injectable id factory keeps replay reproducible
// (P4 — every seam ships a default and accepts a replacement). The default uses
// crypto randomness; hosts running a ReplayManifest inject their own.
// FNV-1a — a deterministic seed for the default rng stream when the host
// supplies neither an rng nor a seed (derived from the instanceId so distinct
// instances get distinct streams without reading the clock).
function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// §5.1 host-supplied remap table {oldInstanceId: newInstanceId}, applied to the
// identity and the per-audience disclosure keys. Unknown ids are left as-is
// (unresolved-reference tolerance). Returns a new document.
function applyRemap(data, remap) {
  if (!remap || typeof remap !== "object") return data;
  const doc = deepClone(data);
  if (doc.identity && doc.identity.instanceId && remap[doc.identity.instanceId]) {
    doc.identity.instanceId = remap[doc.identity.instanceId];
  }
  if (doc.runtime && doc.runtime.disclosures) {
    const out = {};
    for (const secretId of Object.keys(doc.runtime.disclosures)) {
      const perAudience = doc.runtime.disclosures[secretId];
      const mapped = {};
      for (const audience of Object.keys(perAudience)) {
        mapped[remap[audience] || audience] = perAudience[audience];
      }
      out[secretId] = mapped;
    }
    doc.runtime.disclosures = out;
  }
  return doc;
}

let _fallbackCounter = 0;
function defaultInstanceIdFactory() {
  try {
    return "inst_" + require("crypto").randomUUID();
  } catch (e) {
    _fallbackCounter++;
    return "inst_fallback_" + _fallbackCounter;
  }
}

/* -------------------------------------------------------------------------- */
/* The Persona                                                                 */
/* -------------------------------------------------------------------------- */
class Persona {
  // Use Persona.from() / Persona.load() — the constructor assumes validated data.
  constructor(doc, opts) {
    opts = opts || {};
    this.trust = opts.trust || limits.DEFAULT_TRUST;
    this._findings = opts.findings || [];
    this._extensions = opts.extensions || {};

    this.format = doc.format;
    this.ruleset = doc.ruleset;
    this.meta = deepClone(doc.meta) || {};
    this.requires = deepClone(doc.requires) || null;

    // --- identity (§5.1) ---
    const identity = deepClone(doc.identity) || {};
    this.characterId = identity.characterId;
    // instanceId is assigned at instantiation if the document is a template.
    const factory = opts.instanceIdFactory || defaultInstanceIdFactory;
    this.instanceId = identity.instanceId || opts.instanceId || factory();

    // --- rng stream (§13). Precedence: explicit host rng > restored stream
    // from the snapshot > a fresh seeded stream. A restored non-serializable
    // ("host-provided") stream falls through to a fresh one.
    const savedRng = doc.runtime && doc.runtime.rng;
    if (typeof opts.rng === "function") this.rng = opts.rng;
    else if (savedRng && savedRng.algorithm && savedRng.algorithm !== "host-provided") this.rng = restoreRng(savedRng);
    else this.rng = makeRng(opts.seed != null ? opts.seed : hashString(this.instanceId));

    // --- organs ---
    this.sheet = deepClone(doc.sheet) || {};
    this.body = doc.body != null ? new Body(doc.body) : null;
    this.repertoire = deepClone(doc.repertoire) || [];
    this._repertoire = new Repertoire(this.repertoire); // selection model

    // §6.3 / §5.2: an untrusted import may not claim trusted-model disclosure.
    if (this.trust === "untrusted-import" && this.sheet.disclosure === "trusted-model") {
      this.sheet.disclosure = "hybrid";
    }
    if (!this.sheet.disclosure) this.sheet.disclosure = "hybrid"; // R1 default

    // --- the mind organ (§15 migration: npc_mind.js behind the facade) ---
    const mindDoc = deepClone(doc.mind) || {};
    this._mindDoc = mindDoc;
    this.mind = this._buildMind(mindDoc, opts);

    // --- runtime envelope (§12.3): null on disk = template; an instance always
    // owns one (S2). Rehydrated from a snapshot, or created fresh.
    const rt = doc.runtime;
    this.runtime = rt == null
      ? { clock: newClock({ sessionId: opts.sessionId }), cooldowns: {}, activeEffects: [], disclosures: {} }
      : {
          clock: newClock(rt.clock),
          cooldowns: rt.cooldowns ? deepClone(rt.cooldowns) : {},
          activeEffects: Array.isArray(rt.activeEffects) ? deepClone(rt.activeEffects) : [],
          disclosures: rt.disclosures ? deepClone(rt.disclosures) : {}
        };
  }

  get clock() {
    return this.runtime.clock;
  }

  _buildMind(mindDoc, opts) {
    const budget = limits.budgetFor(this.trust);

    // §5.2 authority-scope rule: a character file may instruct its character's
    // VOICE; it may never instruct the system, the host, or other characters.
    // Untrusted imports therefore do not get to supply a raw prompt fragment —
    // we synthesize a fenced brief from structured sheet fields instead.
    const personaText = budget.allowRawPromptFragments
      ? this._composeVoiceBrief(mindDoc)
      : this._composeVoiceBrief(mindDoc, /* structuredOnly */ true);

    const config = Object.assign({}, mindDoc.config || {}, {
      name: this.sheet.name || this.meta.name || "the character",
      persona: personaText,
      personality: mindDoc.personality || {},
      moralCharacter: mindDoc.moralCharacter != null ? mindDoc.moralCharacter : 0
    });

    // Injectable seams pass straight through (P4). The mind draws from the
    // persona's own stream so a snapshot replays exactly (§13).
    if (opts.transport) config.transport = opts.transport;
    config.rng = this.rng;
    if (opts.extractJSON) config.extractJSON = opts.extractJSON;

    const mind = mindDoc.state
      ? Mind.deserialize(config, mindDoc.state)
      : new Mind(config);
    return mind;
  }

  // Build the in-character brief from sheet fields. Character prose occupies a
  // fixed, fenced section (§5.2) — it is never concatenated as bare instructions.
  _composeVoiceBrief(mindDoc, structuredOnly) {
    const s = this.sheet;
    const parts = [];
    if (s.name) parts.push("You are " + s.name + (s.archetype ? ", " + s.archetype : "") + ".");
    if (s.pronouns) parts.push("Pronouns: " + s.pronouns + ".");
    if (s.appearance) parts.push("Appearance: " + s.appearance);
    if (s.voice) parts.push("Voice: " + s.voice);
    if (s.background) parts.push("Background: " + s.background);
    if (Array.isArray(s.goals) && s.goals.length) {
      parts.push("What you want: " + s.goals.map((g) => g.text || g).join("; ") + ".");
    }
    if (Array.isArray(s.taboos) && s.taboos.length) {
      parts.push("Things you will never do: " + s.taboos.map((t) => t.text).filter(Boolean).join("; ") + ".");
    }
    // A local-authored file may append its own raw fragment; an untrusted one may not.
    if (!structuredOnly && mindDoc && typeof mindDoc.voiceFragment === "string") {
      parts.push(mindDoc.voiceFragment);
    }
    return parts.join("\n");
  }

  /* ---------------- disclosure-aware secret access (§6.2/§6.3) ----------- */
  // S1 exposes the SHAPE only; gate evaluation against the relationship map and
  // tone ledger is S3/S6 work. This is here so nothing downstream is tempted to
  // read `sheet.secrets` directly and leak locked content into a prompt.
  visibleSecrets() {
    const mode = this.sheet.disclosure || "hybrid";
    const secrets = Array.isArray(this.sheet.secrets) ? this.sheet.secrets : [];
    if (mode === "trusted-model") {
      return secrets.map((s) => ({ id: s.id, content: s.content, locked: false }));
    }
    if (mode === "need-to-know") return [];
    // hybrid (R1 default): the shape is included, contents excluded.
    return secrets.map((s) => ({ id: s.id, locked: true }));
  }

  /* ---------------- the turn (§9.4) ------------------------------------ */

  // Run one conversational/action turn through the state machine. opts:
  // { transport, host, audience, policy, fastPath, hostConfirmed, ... }. With no
  // transport the normative null transport is used and the turn still runs (I4).
  runTurn(input, opts) {
    return runTurn(this, input, opts);
  }
  // Voice-only retry of a committed turn — re-runs no mechanics (§9.4).
  revoice(input, committed, transport, opts) {
    return revoice(this, input, committed, transport, opts);
  }

  // Legacy direct delegate to the mind organ (bypasses the state machine).
  async respond(playerText) {
    return this.mind.respond(playerText);
  }

  getSnapshot() {
    return this.mind.getSnapshot();
  }

  /* ---------------- body actions (§11, I6) -------------------------------
  // Mutate the body, derive stimuli via the bridge ONCE. The body never touches
  // the mind; the bridge is the only seam. */
  capabilities() {
    return this.body ? capabilities(this.body) : { mayAct: true, maySpeak: true, mayAttack: true, terminal: false };
  }
  applyDamage(n, type, attackerId) { return this._commitBodyDiff(this._requireBody().applyDamage(n, type, attackerId)); }
  heal(n, healerId) { return this._commitBodyDiff(this._requireBody().heal(n, healerId)); }
  addCondition(name, sourceId) { return this._commitBodyDiff(this._requireBody().addCondition(name, sourceId)); }
  removeCondition(name) { return this._commitBodyDiff(this._requireBody().removeCondition(name)); }
  _requireBody() {
    if (!this.body) throw new Error("persona has no body organ");
    return this.body;
  }
  _commitBodyDiff(diff) {
    applyDiff(this.mind, diff); // bridge: derive + apply exactly once
    return diff;
  }

  /* ---------------- deterministic action selection (§9.1–9.2, P5) ------- */

  // Combat stance from mind state; the missing-HP fraction comes from the body.
  combatStance(opts) {
    const o = Object.assign({}, opts);
    if (o.missingHpFraction == null && this.body) o.missingHpFraction = 1 - this.body.hpFraction();
    return this.mind.combatStance(o);
  }

  // Choose an intent deterministically. context: { candidates:[{id,kind,tags,
  // yielded?,downed?}], host:{predicates,flags}, stance? }. Returns
  // { actionId, targetIds }.
  chooseIntent(context) {
    context = context || {};
    const stance = context.stance || this.combatStance(context.stanceOpts).stance;
    return this._repertoire.chooseIntent({
      stance,
      self: { body: this.body, mind: this.mind },
      candidates: context.candidates || [],
      host: context.host || {},
      capabilities: this.capabilities(),
      cooldownActive: (id) => this.cooldownActive(id),
      resources: this.body ? this.body.resources : {},
      rng: this.rng
    });
  }

  /* ---------------- runtime envelope — durations, cooldowns, disclosures (§8) */

  // Add an active effect with a typed Expiry (or null = permanent).
  addEffect(effect, expiry) {
    const e = Object.assign({}, effect, { expiry: expiry || null });
    this.runtime.activeEffects.push(e);
    return e;
  }
  activeEffects() {
    return this.runtime.activeEffects.filter((e) => isLive(e.expiry, this.runtime.clock));
  }

  // Per-entry cooldown, keyed by repertoire entry id, with a typed Expiry.
  setCooldown(entryId, expiry) {
    this.runtime.cooldowns[entryId] = expiry;
    return this;
  }
  cooldownActive(entryId) {
    const e = this.runtime.cooldowns[entryId];
    return e ? isLive(e, this.runtime.clock) : false;
  }

  // Per-audience disclosure (§6.2). Reveals are one-way per listener.
  discloseTo(secretId, instanceId, record) {
    if (!this.runtime.disclosures[secretId]) this.runtime.disclosures[secretId] = {};
    this.runtime.disclosures[secretId][instanceId] = record || { revealed: true };
    return this;
  }
  isDisclosedTo(secretId, instanceId) {
    const d = this.runtime.disclosures[secretId];
    return !!(d && d[instanceId]);
  }

  // Advance the discrete clocks (turn/round) and expire what has lapsed.
  tickTurn() {
    this.runtime.clock = tickClock(this.runtime.clock, "turn");
    this._expire();
    return this;
  }
  tickRound() {
    this.runtime.clock = tickClock(this.runtime.clock, "round");
    this._expire();
    return this;
  }

  // Fictional wall-clock passage (§7.4): drift the mind, advance elapsedHours,
  // optionally roll into a new session, then expire hour/session windows.
  advanceTime(hours, opts) {
    opts = opts || {};
    this.mind.advanceTime(hours); // engine drift (additive)
    this.mind.driftRelationships(); // live relationships settle toward anchors (§7.2)
    this.runtime.clock = advanceHours(this.runtime.clock, hours);
    if (opts.sessionId != null) this.runtime.clock = startSession(this.runtime.clock, opts.sessionId);
    this._expire();
    return this;
  }

  // Begin a new host-scoped session; expire session-clocked windows.
  startSession(sessionId) {
    this.runtime.clock = startSession(this.runtime.clock, sessionId);
    this._expire();
    return this;
  }

  // Drop every effect/cooldown whose window has closed under the current clock.
  _expire() {
    const c = this.runtime.clock;
    this.runtime.activeEffects = this.runtime.activeEffects.filter((e) => isLive(e.expiry, c));
    for (const k of Object.keys(this.runtime.cooldowns)) {
      if (!isLive(this.runtime.cooldowns[k], c)) delete this.runtime.cooldowns[k];
    }
  }

  /* ---------------- serialization (I3) ---------------------------------- */
  serialize() {
    const out = {
      format: fmt.currentFormat(),
      ruleset: this.ruleset || fmt.CURRENT_RULESET,
      meta: deepClone(this.meta),
      identity: {
        characterId: this.characterId,
        instanceId: this.instanceId
      },
      requires: this.requires ? deepClone(this.requires) : null,
      sheet: deepClone(this.sheet),
      body: this.body ? this.body.toJSON() : null, // live hp/conditions + preserved unknowns
      repertoire: deepClone(this.repertoire),
      mind: {
        personality: deepClone(this._mindDoc.personality) || {},
        moralCharacter: this._mindDoc.moralCharacter != null ? this._mindDoc.moralCharacter : 0,
        config: deepClone(this._mindDoc.config) || {},
        // The live mind's full state — this is what makes the round-trip lossless.
        state: this.mind.serialize()
      },
      runtime: {
        clock: Object.assign({}, this.runtime.clock),
        cooldowns: deepClone(this.runtime.cooldowns),
        activeEffects: deepClone(this.runtime.activeEffects),
        disclosures: deepClone(this.runtime.disclosures),
        // A host-injected rng may not be serializable; record that honestly so
        // replay (§13) knows the stream came from outside.
        rng: isSerializableRng(this.rng) ? this.rng.toJSON() : { algorithm: "host-provided" }
      }
    };
    if (this._mindDoc.voiceFragment !== undefined) {
      out.mind.voiceFragment = this._mindDoc.voiceFragment;
    }
    // Namespaced unknown fields ride along verbatim (I3).
    for (const k of Object.keys(this._extensions)) out[k] = deepClone(this._extensions[k]);
    return out;
  }

  toJSON() {
    return this.serialize();
  }

  save(filePath) {
    fs.writeFileSync(filePath, JSON.stringify(this.serialize(), null, 2), "utf8");
    return filePath;
  }

  get findings() {
    return this._findings;
  }
  get warnings() {
    return this._findings.filter((f) => f.severity === "warning");
  }

  /* ---------------- construction ---------------------------------------- */

  // Validate + construct. Fails CLOSED: throws PersonaValidationError on any error.
  // options: { trust, instanceId, instanceIdFactory, rng, seed, sessionId,
  //            remap, transport, extractJSON }.
  static from(data, options) {
    options = options || {};
    if (options.remap) data = applyRemap(data, options.remap);
    const trust = options.trust || limits.DEFAULT_TRUST;
    const result = validate(data, { trust });

    const findings = new Findings();
    findings.items = result.findings.slice();

    if (!result.ok) {
      throw new PersonaValidationError(findings.items);
    }

    const extensions = collectExtensions(data, findings, "");
    return new Persona(data, {
      trust,
      findings: findings.items,
      extensions,
      instanceId: options.instanceId,
      instanceIdFactory: options.instanceIdFactory,
      transport: options.transport,
      rng: options.rng,
      seed: options.seed,
      sessionId: options.sessionId,
      extractJSON: options.extractJSON
    });
  }

  // Non-throwing variant: returns { ok, persona|null, errors, warnings }.
  static tryFrom(data, options) {
    try {
      const p = Persona.from(data, options);
      return { ok: true, persona: p, errors: [], warnings: p.warnings };
    } catch (e) {
      if (e instanceof PersonaValidationError) {
        return {
          ok: false,
          persona: null,
          errors: e.errors,
          warnings: e.findings.filter((f) => f.severity === "warning")
        };
      }
      throw e;
    }
  }

  static load(filePath, options) {
    const raw = fs.readFileSync(filePath, "utf8");
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      const f = new Findings();
      f.error(CODES.NOT_OBJECT, "", "File is not valid JSON: " + e.message);
      throw new PersonaValidationError(f.items);
    }
    return Persona.from(data, options);
  }

  // §5.1: deserialization tolerates unresolved references and accepts a
  // host-supplied remapping table for instance ids.
  static deserialize(data, options) {
    return Persona.from(data, options);
  }
}

module.exports = {
  Persona,
  validate,
  PersonaValidationError,
  CODES,
  WARNINGS,
  format: fmt,
  limits
};
