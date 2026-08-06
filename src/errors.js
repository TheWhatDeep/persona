/* ============================================================================
   src/errors.js — structured validation errors (codes + JSON pointers)
   ============================================================================

   Spec §12.1: "structured errors with codes + JSON pointers". Never throw a bare
   string at a host: every finding carries a stable machine-readable `code`, an
   RFC-6901 JSON pointer to the offending location, and a human `message`.

   Findings come in two severities:
     - error   — the file is invalid. Loading fails closed.
     - warning — the file loads, but something is advisory-only or unfinalized.
                 (Spec §6.1: "A taboo without `restrict` is legal but
                 advisory-only, and validators warn accordingly.")
   ============================================================================ */

"use strict";

// ---- Error codes (stable; hosts may switch on these) ----------------------
const CODES = {
  // structural
  NOT_OBJECT: "E_NOT_OBJECT",
  MISSING_FIELD: "E_MISSING_FIELD",
  TYPE: "E_TYPE",
  UNKNOWN_FIELD: "E_UNKNOWN_FIELD",

  // version triple (§5.3) — unknown majors fail closed (I3)
  FORMAT_INVALID: "E_FORMAT_INVALID",
  FORMAT_UNKNOWN_MAJOR: "E_FORMAT_UNKNOWN_MAJOR",
  RULESET_INVALID: "E_RULESET_INVALID",
  RULESET_UNKNOWN_MAJOR: "E_RULESET_UNKNOWN_MAJOR",
  CONTENT_VERSION_INVALID: "E_CONTENT_VERSION_INVALID",

  // identity (§5.1)
  CHARACTER_ID_INVALID: "E_CHARACTER_ID_INVALID",

  // cross-field (§12.1)
  ID_DUPLICATE: "E_ID_DUPLICATE",
  REF_DANGLING: "E_REF_DANGLING",
  GATE_TOKEN_UNKNOWN: "E_GATE_TOKEN_UNKNOWN",
  DISCLOSURE_INVALID: "E_DISCLOSURE_INVALID",
  HP_BOUNDS: "E_HP_BOUNDS",
  ABILITY_RANGE: "E_ABILITY_RANGE",
  RESOURCE_MISSING: "E_RESOURCE_MISSING",
  EFFECT_UNKNOWN: "E_EFFECT_UNKNOWN",
  CONDITION_UNKNOWN: "E_CONDITION_UNKNOWN",

  // grammars
  DICE_INVALID: "E_DICE_INVALID",
  CONDITION_EXPR_INVALID: "E_CONDITION_EXPR_INVALID",
  TARGET_SPEC_INVALID: "E_TARGET_SPEC_INVALID",

  // normative limits (§12.1)
  LIMIT_STRING: "E_LIMIT_STRING",
  LIMIT_LIST: "E_LIMIT_LIST",
  LIMIT_DEPTH: "E_LIMIT_DEPTH",
  NUMBER_NOT_FINITE: "E_NUMBER_NOT_FINITE",

  // trust (§5.2)
  TRUST_BUDGET: "E_TRUST_BUDGET",
  TRUST_MODE_INVALID: "E_TRUST_MODE_INVALID"
};

const WARNINGS = {
  // R6: the format discriminator is a placeholder until it finalizes pre-release.
  FORMAT_UNNAMESPACED: "W_FORMAT_UNNAMESPACED",
  // §6.1: a taboo without `restrict` cannot be hard-gated.
  TABOO_ADVISORY_ONLY: "W_TABOO_ADVISORY_ONLY",
  // §5.2: capability stripped because the file is an untrusted import.
  TRUST_CAPABILITY_STRIPPED: "W_TRUST_CAPABILITY_STRIPPED",
  // I3: an unknown field was preserved (namespaced) or dropped (bare).
  UNKNOWN_FIELD_PRESERVED: "W_UNKNOWN_FIELD_PRESERVED",
  UNKNOWN_FIELD_DROPPED: "W_UNKNOWN_FIELD_DROPPED"
};

// RFC 6901 escaping: "~" -> "~0", "/" -> "~1"
function escapeToken(token) {
  return String(token).replace(/~/g, "~0").replace(/\//g, "~1");
}

// Build a JSON pointer from path segments: ptr("sheet","secrets",0,"gate")
function ptr() {
  const parts = Array.prototype.slice.call(arguments);
  if (!parts.length) return "";
  return "/" + parts.map(escapeToken).join("/");
}

function makeFinding(severity, code, pointer, message, extra) {
  const f = { severity, code, pointer: pointer || "", message: String(message) };
  if (extra && typeof extra === "object") Object.assign(f, extra);
  return f;
}

// A collector so validators can accumulate without throwing.
class Findings {
  constructor() {
    this.items = [];
  }
  error(code, pointer, message, extra) {
    this.items.push(makeFinding("error", code, pointer, message, extra));
    return this;
  }
  warn(code, pointer, message, extra) {
    this.items.push(makeFinding("warning", code, pointer, message, extra));
    return this;
  }
  get errors() {
    return this.items.filter((f) => f.severity === "error");
  }
  get warnings() {
    return this.items.filter((f) => f.severity === "warning");
  }
  get ok() {
    return this.errors.length === 0;
  }
  concat(other) {
    if (other && other.items) this.items = this.items.concat(other.items);
    return this;
  }
}

// Thrown by load-style APIs that must fail closed.
class PersonaValidationError extends Error {
  constructor(findings) {
    const errs = findings.filter((f) => f.severity === "error");
    super(
      "persona validation failed with " +
        errs.length +
        " error(s): " +
        errs.slice(0, 3).map((e) => e.code + " at " + (e.pointer || "/")).join(", ") +
        (errs.length > 3 ? ", …" : "")
    );
    this.name = "PersonaValidationError";
    this.findings = findings;
    this.errors = errs;
  }
}

module.exports = { CODES, WARNINGS, ptr, escapeToken, makeFinding, Findings, PersonaValidationError };
