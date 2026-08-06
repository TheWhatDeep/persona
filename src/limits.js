/* ============================================================================
   src/limits.js — normative limits (§12.1) and trust-mode budgets (§5.2)
   ============================================================================

   Spec §12.1: "Plus normative limits: string lengths, list counts, nesting
   depth, finite numbers, no NaN/∞."

   Spec §5.2: an `untrusted-import` is executable prompt material from a stranger.
   Size budgets are enforced STRICTLY in that mode; `local-authored` gets generous
   limits. This module is the single source of truth for both, so a budget is
   never re-guessed at a call site.

   TUNING: every number here is an argued default, not a settled truth — they are
   candidates for the demo-gate tuning pass.
   ============================================================================ */

"use strict";

const { CODES, ptr } = require("./errors.js");

const TRUST_MODES = ["local-authored", "untrusted-import"];
const DEFAULT_TRUST = "untrusted-import"; // safe default: a file of unknown origin

// Per-trust-mode budgets.
const BUDGETS = {
  "local-authored": {
    maxStringChars: 8000, // any single string field
    maxProseChars: 20000, // sheet.background and friends
    maxListItems: 200, // any single array
    maxDepth: 12, // JSON nesting depth
    maxTotalBytes: 2 * 1024 * 1024, // whole file, serialized
    allowRawPromptFragments: true,
    allowHostHooks: true
  },
  "untrusted-import": {
    maxStringChars: 2000,
    maxProseChars: 6000,
    maxListItems: 60,
    maxDepth: 8,
    maxTotalBytes: 256 * 1024,
    allowRawPromptFragments: false, // §5.2 authority-scope rule
    allowHostHooks: false
  }
};

function budgetFor(trust) {
  return BUDGETS[trust] || BUDGETS[DEFAULT_TRUST];
}

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

// Walk the whole document enforcing depth, string length, list count, and
// number finiteness. Pure structural pass — semantic checks live in validate.js.
function enforceStructuralLimits(data, trust, findings) {
  const budget = budgetFor(trust);

  function walk(node, path, depth) {
    if (depth > budget.maxDepth) {
      findings.error(
        CODES.LIMIT_DEPTH,
        ptr.apply(null, path),
        "Nesting depth exceeds " + budget.maxDepth + " (trust: " + trust + ")."
      );
      return;
    }
    if (node === null || node === undefined) return;

    if (typeof node === "number") {
      if (!Number.isFinite(node)) {
        findings.error(
          CODES.NUMBER_NOT_FINITE,
          ptr.apply(null, path),
          "Numbers must be finite (no NaN, Infinity, -Infinity)."
        );
      }
      return;
    }

    if (typeof node === "string") {
      // Prose fields get the larger allowance.
      const key = path.length ? String(path[path.length - 1]) : "";
      const isProse = key === "background" || key === "content" || key === "persona";
      const cap = isProse ? budget.maxProseChars : budget.maxStringChars;
      if (node.length > cap) {
        findings.error(
          CODES.LIMIT_STRING,
          ptr.apply(null, path),
          "String length " + node.length + " exceeds " + cap + " (trust: " + trust + ")."
        );
      }
      return;
    }

    if (Array.isArray(node)) {
      if (node.length > budget.maxListItems) {
        findings.error(
          CODES.LIMIT_LIST,
          ptr.apply(null, path),
          "List length " + node.length + " exceeds " + budget.maxListItems + " (trust: " + trust + ")."
        );
      }
      const n = Math.min(node.length, budget.maxListItems);
      for (let i = 0; i < n; i++) walk(node[i], path.concat(i), depth + 1);
      return;
    }

    if (typeof node === "object") {
      for (const k of Object.keys(node)) walk(node[k], path.concat(k), depth + 1);
    }
  }

  walk(data, [], 0);
}

// Whole-file size budget. Checked against the serialized form so it reflects
// what actually crossed the trust boundary.
function enforceSizeBudget(data, trust, findings) {
  const budget = budgetFor(trust);
  let bytes;
  try {
    bytes = Buffer.byteLength(JSON.stringify(data), "utf8");
  } catch (e) {
    findings.error(CODES.TYPE, "", "Document is not JSON-serializable: " + e.message);
    return;
  }
  if (bytes > budget.maxTotalBytes) {
    findings.error(
      CODES.TRUST_BUDGET,
      "",
      "Document size " + bytes + " bytes exceeds the " + trust + " budget of " + budget.maxTotalBytes + " bytes."
    );
  }
}

function checkTrustMode(trust, findings) {
  if (TRUST_MODES.indexOf(trust) === -1) {
    findings.error(
      CODES.TRUST_MODE_INVALID,
      "",
      'Unknown trust mode "' + trust + '". Expected one of: ' + TRUST_MODES.join(", ") + "."
    );
    return null;
  }
  return trust;
}

module.exports = {
  TRUST_MODES,
  DEFAULT_TRUST,
  BUDGETS,
  budgetFor,
  isFiniteNumber,
  enforceStructuralLimits,
  enforceSizeBudget,
  checkTrustMode
};
