/* ============================================================================
   src/persona.js — the Persona facade (D1, D2, §5, §12.3, I3)
   ============================================================================

   One portable document, four organs, one runtime envelope:

       sheet   — identity and narrative constraint      (data, S1)
       mind    — the shipped psychology (npc_mind.js)   (wrapped here, §15)
       body    — d20 stat block                         (data in S1; API in S3)
       repertoire — actions/spells                      (data in S1; logic in S4)
       runtime — null = template, populated = snapshot   (§12.3)

   S1 SCOPE. This is the FORMAT slice: load, validate, identify, trust-gate,
   serialize, round-trip. Behavior lands in later slices:
     - clocks / advanceTime / activeEffects  → S2
     - body mechanics + bridge + ledger      → S3
     - repertoire selection / combatStance   → S4
     - the Judge                             → S5
     - the turn state machine                → S6
   `respond()` is deliberately delegated straight to the mind organ so the 174
   legacy tests keep passing unchanged; the state machine replaces it in S6.

   I3 — semantically lossless round-trip. Two guarantees implemented here:
     1. Every organ survives serialize -> deserialize.
     2. NAMESPACED unknown fields are preserved verbatim; bare unknown fields are
        dropped with a warning (they cannot be attributed to anyone). "Namespaced"
        means a key containing a dot ("vendor.thing") or prefixed "x-".
   ============================================================================ */

"use strict";

const path = require("path");
const fs = require("fs");

const { CODES, WARNINGS, ptr, Findings, PersonaValidationError } = require("./errors.js");
const fmt = require("./format.js");
const limits = require("./limits.js");
const { validate } = require("./validate.js");
const { NPCMind } = require(path.join(__dirname, "..", "legacy", "npc_mind.js"));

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
    this.instanceId = identity.instanceId || factory();

    // --- organs ---
    this.sheet = deepClone(doc.sheet) || {};
    this.body = deepClone(doc.body) || null;
    this.repertoire = deepClone(doc.repertoire) || [];

    // §6.3 / §5.2: an untrusted import may not claim trusted-model disclosure.
    if (this.trust === "untrusted-import" && this.sheet.disclosure === "trusted-model") {
      this.sheet.disclosure = "hybrid";
    }
    if (!this.sheet.disclosure) this.sheet.disclosure = "hybrid"; // R1 default

    // --- the mind organ (§15 migration: npc_mind.js behind the facade) ---
    const mindDoc = deepClone(doc.mind) || {};
    this._mindDoc = mindDoc;
    this.mind = this._buildMind(mindDoc, opts);

    // --- runtime envelope (§12.3): null = template, object = snapshot ---
    this.runtime = deepClone(doc.runtime) || null;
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

    // Injectable seams pass straight through (P4).
    if (opts.transport) config.transport = opts.transport;
    if (opts.rng) config.rng = opts.rng;
    if (opts.extractJSON) config.extractJSON = opts.extractJSON;

    const mind = mindDoc.state
      ? NPCMind.deserialize(config, mindDoc.state)
      : new NPCMind(config);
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

  /* ---------------- the turn (delegated in S1; state machine is S6) ------ */
  async respond(playerText) {
    return this.mind.respond(playerText);
  }

  getSnapshot() {
    return this.mind.getSnapshot();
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
      body: this.body ? deepClone(this.body) : null,
      repertoire: deepClone(this.repertoire),
      mind: {
        personality: deepClone(this._mindDoc.personality) || {},
        moralCharacter: this._mindDoc.moralCharacter != null ? this._mindDoc.moralCharacter : 0,
        config: deepClone(this._mindDoc.config) || {},
        // The live mind's full state — this is what makes the round-trip lossless.
        state: this.mind.serialize()
      },
      runtime: this.runtime ? deepClone(this.runtime) : null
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
  static from(data, options) {
    options = options || {};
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
      instanceIdFactory: options.instanceIdFactory,
      transport: options.transport,
      rng: options.rng,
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
    options = options || {};
    const remap = options.remap || null;
    let doc = data;
    if (remap && typeof remap === "object") {
      doc = deepClone(data);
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
    }
    return Persona.from(doc, options);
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
