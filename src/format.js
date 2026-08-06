/* ============================================================================
   src/format.js — the version triple (§5.3) and the format discriminator (R6)
   ============================================================================

   Three independent versions, never conflated:

     format            — schema shape, namespaced per R6.  e.g. "<ns>.persona/1"
     ruleset           — behavioral constants + the normative template-
                         materialization algorithm.        e.g. "persona-core/1.0.0"
     meta.contentVersion — the authored character itself.   e.g. "1.0.0"

   I3: "Unknown major `format`/`ruleset` versions fail closed." Majors are the
   only compatibility axis checked here; minors/patches are informational.

   ---------------------------------------------------------------------------
   R6 STATUS — FOUNDER DECISION PENDING
   ---------------------------------------------------------------------------
   R6 ratifies that the discriminator is NAMESPACED, with `<ns>.persona/1` as an
   explicit PLACEHOLDER that "finalizes before the first public release." We are
   pre-release, so the placeholder governs and this module is the single source
   of truth: set NAMESPACE once and every fixture, validator, and writer follows.

   Two forms are accepted today:
     - "<ns>.persona/1"  — canonical namespaced form (any ns pre-finalization)
     - "persona/1"       — BARE form, accepted with a W_FORMAT_UNNAMESPACED
                           warning because the repo README currently documents it.
   The bare form is a pre-release courtesy, not a ratified alias. Finalizing R6
   is a one-line change here (set NAMESPACE, flip ALLOW_BARE_FORMAT to false).
   ============================================================================ */

"use strict";

const { CODES, WARNINGS, ptr } = require("./errors.js");

// --- R6 knobs (the one place to change when the namespace finalizes) -------
const NAMESPACE = null; // null = unfinalized placeholder <ns>
const ALLOW_BARE_FORMAT = true; // accept "persona/1" with a warning, pre-release only
const FORMAT_NAME = "persona";
const SUPPORTED_FORMAT_MAJOR = 1;

const RULESET_NAME = "persona-core";
const SUPPORTED_RULESET_MAJOR = 1;
const CURRENT_RULESET = "persona-core/1.0.0";

// The format string this build WRITES when serializing.
function currentFormat() {
  return (NAMESPACE ? NAMESPACE + "." : "") + FORMAT_NAME + "/" + SUPPORTED_FORMAT_MAJOR;
}

/* -------------------------------------------------------------------------- */
/* semver (major.minor.patch) — bounded, no ranges, no pre-release tags        */
/* -------------------------------------------------------------------------- */
const SEMVER_RE = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;

function parseSemver(str) {
  const m = SEMVER_RE.exec(String(str));
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], raw: String(str) };
}

/* -------------------------------------------------------------------------- */
/* format: [<ns>.]persona/<major>                                             */
/* -------------------------------------------------------------------------- */
// ns: lowercase alnum + dashes, dot-separated labels (e.g. "com.example")
const FORMAT_RE = /^(?:([a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*)\.)?([a-z][a-z0-9-]*)\/(0|[1-9]\d{0,3})$/;

function parseFormat(str) {
  if (typeof str !== "string") return null;
  const m = FORMAT_RE.exec(str);
  if (!m) return null;
  return { ns: m[1] || null, name: m[2], major: +m[3], raw: str };
}

// Validate a format string into a Findings collector. Fails closed on unknown major.
function checkFormat(value, findings, pointer) {
  const p = pointer || ptr("format");
  if (typeof value !== "string" || !value) {
    findings.error(CODES.MISSING_FIELD, p, "`format` is required and must be a string.");
    return null;
  }
  const parsed = parseFormat(value);
  if (!parsed) {
    findings.error(
      CODES.FORMAT_INVALID,
      p,
      'Malformed `format`. Expected "<ns>.' + FORMAT_NAME + "/" + SUPPORTED_FORMAT_MAJOR + '" (got "' + value + '").'
    );
    return null;
  }
  if (parsed.name !== FORMAT_NAME) {
    findings.error(
      CODES.FORMAT_INVALID,
      p,
      'Unknown format name "' + parsed.name + '"; expected "' + FORMAT_NAME + '".'
    );
    return null;
  }
  // I3: unknown MAJOR fails closed.
  if (parsed.major !== SUPPORTED_FORMAT_MAJOR) {
    findings.error(
      CODES.FORMAT_UNKNOWN_MAJOR,
      p,
      "Unsupported format major " + parsed.major + "; this build supports " + SUPPORTED_FORMAT_MAJOR + " only."
    );
    return null;
  }
  if (!parsed.ns) {
    if (!ALLOW_BARE_FORMAT) {
      findings.error(CODES.FORMAT_INVALID, p, "`format` must be namespaced (R6).");
      return null;
    }
    findings.warn(
      WARNINGS.FORMAT_UNNAMESPACED,
      p,
      "`format` is un-namespaced. R6 requires a namespaced discriminator; the " +
        "namespace finalizes before first public release."
    );
  } else if (NAMESPACE && parsed.ns !== NAMESPACE) {
    findings.warn(
      WARNINGS.FORMAT_UNNAMESPACED,
      p,
      'Format namespace "' + parsed.ns + '" differs from this build\'s "' + NAMESPACE + '".'
    );
  }
  return parsed;
}

/* -------------------------------------------------------------------------- */
/* ruleset: persona-core/<semver>                                             */
/* -------------------------------------------------------------------------- */
const RULESET_RE = /^([a-z][a-z0-9-]*)\/(.+)$/;

function parseRuleset(str) {
  if (typeof str !== "string") return null;
  const m = RULESET_RE.exec(str);
  if (!m) return null;
  const ver = parseSemver(m[2]);
  if (!ver) return null;
  return { name: m[1], version: ver, major: ver.major, raw: str };
}

function checkRuleset(value, findings, pointer) {
  const p = pointer || ptr("ruleset");
  if (typeof value !== "string" || !value) {
    findings.error(CODES.MISSING_FIELD, p, "`ruleset` is required and must be a string.");
    return null;
  }
  const parsed = parseRuleset(value);
  if (!parsed) {
    findings.error(
      CODES.RULESET_INVALID,
      p,
      'Malformed `ruleset`. Expected "' + RULESET_NAME + '/<major.minor.patch>" (got "' + value + '").'
    );
    return null;
  }
  if (parsed.name !== RULESET_NAME) {
    findings.error(
      CODES.RULESET_INVALID,
      p,
      'Unknown ruleset "' + parsed.name + '"; this build implements "' + RULESET_NAME + '".'
    );
    return null;
  }
  // I3: unknown MAJOR fails closed.
  if (parsed.major !== SUPPORTED_RULESET_MAJOR) {
    findings.error(
      CODES.RULESET_UNKNOWN_MAJOR,
      p,
      "Unsupported ruleset major " + parsed.major + "; this build supports " + SUPPORTED_RULESET_MAJOR + " only."
    );
    return null;
  }
  return parsed;
}

/* -------------------------------------------------------------------------- */
/* meta.contentVersion — the authored character version (informational)       */
/* -------------------------------------------------------------------------- */
function checkContentVersion(value, findings, pointer) {
  const p = pointer || ptr("meta", "contentVersion");
  if (value == null) {
    findings.error(CODES.MISSING_FIELD, p, "`meta.contentVersion` is required.");
    return null;
  }
  const ver = parseSemver(value);
  if (!ver) {
    findings.error(
      CODES.CONTENT_VERSION_INVALID,
      p,
      '`meta.contentVersion` must be "major.minor.patch" (got "' + value + '").'
    );
    return null;
  }
  return ver;
}

module.exports = {
  NAMESPACE,
  ALLOW_BARE_FORMAT,
  FORMAT_NAME,
  SUPPORTED_FORMAT_MAJOR,
  RULESET_NAME,
  SUPPORTED_RULESET_MAJOR,
  CURRENT_RULESET,
  currentFormat,
  parseSemver,
  parseFormat,
  parseRuleset,
  checkFormat,
  checkRuleset,
  checkContentVersion
};
