/* ============================================================================
   src/validate.js — the reference validator (§12)
   ============================================================================

   Spec §12.1 cross-field validation: "duplicate ids, dangling `lies.ref`, unknown
   gate tokens, missing resources, HP bounds, unknown effects/conditions —
   structured errors with codes + JSON pointers."

   SCOPE (S1). This validates the DATA SHAPE of all four organs plus the version
   triple, identity, and trust budgets. It does NOT implement behavior:
     - body mechanics (applyDamage/heal)          → S3
     - repertoire selection / combatStance        → S4
     - the Judge and resolution                   → S5
   ConditionExpr and TargetSpec are validated STRUCTURALLY here (§9.1) because a
   malformed one must never reach the evaluator; their runtime evaluation is S4.

   The validator never throws on bad input — it returns findings. Only the
   load-style APIs in persona.js fail closed by throwing.
   ============================================================================ */

"use strict";

const { CODES, WARNINGS, ptr, Findings } = require("./errors.js");
const fmt = require("./format.js");
const limits = require("./limits.js");
const { parseDice } = require("./dice.js");
const body = require("./body.js");

/* ---- fixed vocabularies (engine-owned; the AI can never extend these) ---- */

// §6.2 gate tokens. "reciprocity" and "warmth-now" are engine-derived from the
// tone ledger; "insight" is host-fired.
const GATE_TOKENS = ["reciprocity", "warmth-now", "insight"];
const GATE_CLOCKS = ["turn", "round", "hours", "session"];

// §6.3 disclosure modes (R1: hybrid is the default).
const DISCLOSURE_MODES = ["hybrid", "need-to-know", "trusted-model"];

// §11 conditions the default ruleset understands — owned by the body organ
// (the d20 set + the engine's explicit states, incl. `frozen` for the freeze
// CoreIntent) so validator and runtime can never disagree.
const KNOWN_CONDITIONS = Array.from(body.KNOWN_CONDITIONS);

// §10.3 / §9.1 effect types the default ruleset understands.
const KNOWN_EFFECTS = [
  "damage", "heal", "condition.add", "condition.remove",
  "environment.flag", "resource.spend", "resource.restore",
  "ac_bonus", "save_bonus", "move", "allegiance.change"
];

// §9.1 TargetSpec kinds.
const TARGET_KINDS = ["self", "entity", "item", "location"];

// §9.1 repertoire entry kinds.
const ENTRY_KINDS = ["attack", "spell", "utility", "social", "movement"];

// §9.1 CoreIntents are non-authorable — a file may not redefine them.
const CORE_INTENTS = ["hold", "yield", "freeze", "attempt_escape"];

const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];
const ABILITY_MIN = 1;
const ABILITY_MAX = 30; // d20 convention

/* -------------------------------------------------------------------------- */
/* small helpers                                                              */
/* -------------------------------------------------------------------------- */
function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}
function requireField(obj, key, path, findings, predicate, expected) {
  const v = obj ? obj[key] : undefined;
  if (v === undefined || v === null) {
    findings.error(CODES.MISSING_FIELD, ptr.apply(null, path.concat(key)), "`" + key + "` is required.");
    return undefined;
  }
  if (predicate && !predicate(v)) {
    findings.error(
      CODES.TYPE,
      ptr.apply(null, path.concat(key)),
      "`" + key + "` must be " + (expected || "the correct type") + "."
    );
    return undefined;
  }
  return v;
}

/* -------------------------------------------------------------------------- */
/* ConditionExpr (§6.1, §9.1) — all/any, explicitly nested                    */
/* -------------------------------------------------------------------------- */
const MAX_CONDITION_DEPTH = 6;

// Leaf predicate forms the default ruleset recognizes structurally.
const LEAF_KEYS = [
  "actionIn", "targetHasAnyTag", "targetHasAllTags", "hostPredicate",
  "actorHasCondition", "targetHasCondition", "flagSet", "resourceAtLeast"
];

function validateConditionExpr(expr, path, findings, depth) {
  depth = depth || 0;
  const p = ptr.apply(null, path);
  if (depth > MAX_CONDITION_DEPTH) {
    findings.error(CODES.LIMIT_DEPTH, p, "ConditionExpr nesting exceeds " + MAX_CONDITION_DEPTH + ".");
    return;
  }
  if (!isPlainObject(expr)) {
    findings.error(CODES.CONDITION_EXPR_INVALID, p, "ConditionExpr must be an object.");
    return;
  }
  const keys = Object.keys(expr);
  if (keys.length === 0) {
    findings.error(CODES.CONDITION_EXPR_INVALID, p, "ConditionExpr must not be empty.");
    return;
  }

  // Combinator form: { all: [...] } or { any: [...] }
  if (keys.indexOf("all") !== -1 || keys.indexOf("any") !== -1) {
    for (const comb of ["all", "any"]) {
      if (!(comb in expr)) continue;
      const arr = expr[comb];
      if (!Array.isArray(arr) || arr.length === 0) {
        findings.error(
          CODES.CONDITION_EXPR_INVALID,
          ptr.apply(null, path.concat(comb)),
          "`" + comb + "` must be a non-empty array."
        );
        continue;
      }
      arr.forEach((sub, i) => validateConditionExpr(sub, path.concat(comb, i), findings, depth + 1));
    }
    return;
  }

  // Leaf form: exactly one recognized predicate key.
  const unknown = keys.filter((k) => LEAF_KEYS.indexOf(k) === -1);
  if (unknown.length) {
    findings.error(
      CODES.CONDITION_EXPR_INVALID,
      p,
      "Unknown ConditionExpr key(s): " + unknown.join(", ") + ". Legal leaves: " + LEAF_KEYS.join(", ") + "."
    );
    return;
  }
  // Shape-check the leaves that carry lists/strings.
  for (const k of keys) {
    const v = expr[k];
    if (k === "actionIn" || k === "targetHasAnyTag" || k === "targetHasAllTags") {
      if (!Array.isArray(v) || !v.length || !v.every(isNonEmptyString)) {
        findings.error(
          CODES.CONDITION_EXPR_INVALID,
          ptr.apply(null, path.concat(k)),
          "`" + k + "` must be a non-empty array of strings."
        );
      }
    } else if (k === "hostPredicate" || k === "flagSet" || k === "actorHasCondition" || k === "targetHasCondition") {
      if (!isNonEmptyString(v)) {
        findings.error(
          CODES.CONDITION_EXPR_INVALID,
          ptr.apply(null, path.concat(k)),
          "`" + k + "` must be a non-empty string."
        );
      }
      if ((k === "actorHasCondition" || k === "targetHasCondition") && isNonEmptyString(v) &&
          KNOWN_CONDITIONS.indexOf(v) === -1) {
        findings.error(
          CODES.CONDITION_UNKNOWN,
          ptr.apply(null, path.concat(k)),
          'Unknown condition "' + v + '".'
        );
      }
    } else if (k === "resourceAtLeast") {
      if (!isPlainObject(v) || !isNonEmptyString(v.id) || !limits.isFiniteNumber(v.amount)) {
        findings.error(
          CODES.CONDITION_EXPR_INVALID,
          ptr.apply(null, path.concat(k)),
          "`resourceAtLeast` must be { id: string, amount: finite number }."
        );
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* TargetSpec (§9.1)                                                          */
/* -------------------------------------------------------------------------- */
function validateTargetSpec(spec, path, findings) {
  const p = ptr.apply(null, path);
  if (!isPlainObject(spec)) {
    findings.error(CODES.TARGET_SPEC_INVALID, p, "`targeting` must be an object.");
    return;
  }
  if (TARGET_KINDS.indexOf(spec.kind) === -1) {
    findings.error(
      CODES.TARGET_SPEC_INVALID,
      ptr.apply(null, path.concat("kind")),
      "`targeting.kind` must be one of: " + TARGET_KINDS.join(", ") + "."
    );
  }
  for (const key of ["min", "max"]) {
    if (spec[key] === undefined) continue;
    if (!Number.isInteger(spec[key]) || spec[key] < 0 || spec[key] > 50) {
      findings.error(
        CODES.TARGET_SPEC_INVALID,
        ptr.apply(null, path.concat(key)),
        "`targeting." + key + "` must be an integer 0..50."
      );
    }
  }
  if (Number.isInteger(spec.min) && Number.isInteger(spec.max) && spec.min > spec.max) {
    findings.error(
      CODES.TARGET_SPEC_INVALID,
      p,
      "`targeting.min` (" + spec.min + ") exceeds `targeting.max` (" + spec.max + ")."
    );
  }
  if (spec.kind === "self" && Number.isInteger(spec.max) && spec.max > 1) {
    findings.error(CODES.TARGET_SPEC_INVALID, p, '`targeting.kind: "self"` cannot have max > 1.');
  }
  if (spec.filters !== undefined && (!Array.isArray(spec.filters) || !spec.filters.every(isNonEmptyString))) {
    findings.error(
      CODES.TARGET_SPEC_INVALID,
      ptr.apply(null, path.concat("filters")),
      "`targeting.filters` must be an array of strings."
    );
  }
  if (spec.range !== undefined && !limits.isFiniteNumber(spec.range)) {
    findings.error(
      CODES.TARGET_SPEC_INVALID,
      ptr.apply(null, path.concat("range")),
      "`targeting.range` must be a finite number."
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Effects (§10.3)                                                            */
/* -------------------------------------------------------------------------- */
function validateEffect(eff, path, findings) {
  const p = ptr.apply(null, path);
  if (!isPlainObject(eff)) {
    findings.error(CODES.TYPE, p, "Effect must be an object.");
    return;
  }
  if (!isNonEmptyString(eff.type)) {
    findings.error(CODES.MISSING_FIELD, ptr.apply(null, path.concat("type")), "Effect `type` is required.");
    return;
  }
  if (KNOWN_EFFECTS.indexOf(eff.type) === -1) {
    findings.error(
      CODES.EFFECT_UNKNOWN,
      ptr.apply(null, path.concat("type")),
      'Unknown effect type "' + eff.type + '". Known: ' + KNOWN_EFFECTS.join(", ") + "."
    );
    return;
  }
  if (eff.type === "damage" || eff.type === "heal") {
    if (eff.amount !== undefined) {
      const r = parseDice(eff.amount);
      if (!r.ok) {
        findings.error(
          CODES.DICE_INVALID,
          ptr.apply(null, path.concat("amount")),
          "Invalid dice expression: " + r.reason + "."
        );
      }
    }
  }
  if (eff.type === "condition.add" || eff.type === "condition.remove") {
    if (!isNonEmptyString(eff.condition)) {
      findings.error(
        CODES.MISSING_FIELD,
        ptr.apply(null, path.concat("condition")),
        "`condition` is required for " + eff.type + "."
      );
    } else if (KNOWN_CONDITIONS.indexOf(eff.condition) === -1) {
      findings.error(
        CODES.CONDITION_UNKNOWN,
        ptr.apply(null, path.concat("condition")),
        'Unknown condition "' + eff.condition + '".'
      );
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Organ validators                                                           */
/* -------------------------------------------------------------------------- */

function validateSheet(sheet, findings, ctx) {
  const path = ["sheet"];
  if (!isPlainObject(sheet)) {
    findings.error(CODES.MISSING_FIELD, ptr("sheet"), "`sheet` organ is required and must be an object.");
    return;
  }
  requireField(sheet, "name", path, findings, isNonEmptyString, "a non-empty string");

  // disclosure (§6.3) — default hybrid per R1.
  if (sheet.disclosure !== undefined && DISCLOSURE_MODES.indexOf(sheet.disclosure) === -1) {
    findings.error(
      CODES.DISCLOSURE_INVALID,
      ptr("sheet", "disclosure"),
      "`disclosure` must be one of: " + DISCLOSURE_MODES.join(", ") + "."
    );
  }
  if (sheet.disclosure === "trusted-model" && ctx.trust === "untrusted-import") {
    findings.warn(
      WARNINGS.TRUST_CAPABILITY_STRIPPED,
      ptr("sheet", "disclosure"),
      'disclosure "trusted-model" carries no confidentiality guarantee and is downgraded to ' +
        '"hybrid" for an untrusted-import.'
    );
  }

  // lies — ids unique, referenced by secrets.belowGate.ref
  const lieIds = new Set();
  if (sheet.lies !== undefined) {
    if (!Array.isArray(sheet.lies)) {
      findings.error(CODES.TYPE, ptr("sheet", "lies"), "`lies` must be an array.");
    } else {
      sheet.lies.forEach((lie, i) => {
        const lp = ["sheet", "lies", i];
        if (!isPlainObject(lie)) {
          findings.error(CODES.TYPE, ptr.apply(null, lp), "Each lie must be an object.");
          return;
        }
        const id = requireField(lie, "id", lp, findings, isNonEmptyString, "a non-empty string");
        if (id !== undefined) {
          if (lieIds.has(id)) {
            findings.error(CODES.ID_DUPLICATE, ptr.apply(null, lp.concat("id")), 'Duplicate lie id "' + id + '".');
          }
          lieIds.add(id);
        }
        requireField(lie, "line", lp, findings, isNonEmptyString, "a non-empty string");
      });
    }
  }
  ctx.lieIds = lieIds;

  // secrets — ids unique, gate tokens/clocks known, belowGate.ref resolves
  const secretIds = new Set();
  if (sheet.secrets !== undefined) {
    if (!Array.isArray(sheet.secrets)) {
      findings.error(CODES.TYPE, ptr("sheet", "secrets"), "`secrets` must be an array.");
    } else {
      sheet.secrets.forEach((sec, i) => {
        const sp = ["sheet", "secrets", i];
        if (!isPlainObject(sec)) {
          findings.error(CODES.TYPE, ptr.apply(null, sp), "Each secret must be an object.");
          return;
        }
        const id = requireField(sec, "id", sp, findings, isNonEmptyString, "a non-empty string");
        if (id !== undefined) {
          if (secretIds.has(id)) {
            findings.error(CODES.ID_DUPLICATE, ptr.apply(null, sp.concat("id")), 'Duplicate secret id "' + id + '".');
          }
          secretIds.add(id);
        }
        requireField(sec, "content", sp, findings, isNonEmptyString, "a non-empty string");

        if (sec.gate !== undefined) {
          const gp = sp.concat("gate");
          if (!isPlainObject(sec.gate)) {
            findings.error(CODES.TYPE, ptr.apply(null, gp), "`gate` must be an object.");
          } else {
            if (sec.gate.trust !== undefined) {
              if (!limits.isFiniteNumber(sec.gate.trust) || sec.gate.trust < 0 || sec.gate.trust > 100) {
                findings.error(
                  CODES.TYPE,
                  ptr.apply(null, gp.concat("trust")),
                  "`gate.trust` must be a finite number 0..100."
                );
              }
            }
            if (sec.gate.requires !== undefined) {
              if (!Array.isArray(sec.gate.requires)) {
                findings.error(CODES.TYPE, ptr.apply(null, gp.concat("requires")), "`gate.requires` must be an array.");
              } else {
                sec.gate.requires.forEach((tok, ti) => {
                  if (GATE_TOKENS.indexOf(tok) === -1) {
                    findings.error(
                      CODES.GATE_TOKEN_UNKNOWN,
                      ptr.apply(null, gp.concat("requires", ti)),
                      'Unknown gate token "' + tok + '". Known: ' + GATE_TOKENS.join(", ") + "."
                    );
                  }
                });
              }
            }
            if (sec.gate.clock !== undefined && GATE_CLOCKS.indexOf(sec.gate.clock) === -1) {
              findings.error(
                CODES.GATE_TOKEN_UNKNOWN,
                ptr.apply(null, gp.concat("clock")),
                '`gate.clock` must be one of: ' + GATE_CLOCKS.join(", ") + "."
              );
            }
          }
        }

        // belowGate.ref must resolve into lies (the dangling-ref check).
        if (sec.belowGate !== undefined) {
          const bp = sp.concat("belowGate");
          if (!isPlainObject(sec.belowGate)) {
            findings.error(CODES.TYPE, ptr.apply(null, bp), "`belowGate` must be an object.");
          } else if (sec.belowGate.mode === "lie") {
            const ref = sec.belowGate.ref;
            if (!isNonEmptyString(ref)) {
              findings.error(
                CODES.MISSING_FIELD,
                ptr.apply(null, bp.concat("ref")),
                '`belowGate.ref` is required when mode is "lie".'
              );
            } else if (!lieIds.has(ref)) {
              findings.error(
                CODES.REF_DANGLING,
                ptr.apply(null, bp.concat("ref")),
                'belowGate.ref "' + ref + '" does not match any `sheet.lies[].id`.'
              );
            }
          }
        }
      });
    }
  }
  ctx.secretIds = secretIds;

  // taboos — §6.1: no `restrict` is legal but advisory-only; warn.
  if (sheet.taboos !== undefined) {
    if (!Array.isArray(sheet.taboos)) {
      findings.error(CODES.TYPE, ptr("sheet", "taboos"), "`taboos` must be an array.");
    } else {
      sheet.taboos.forEach((tab, i) => {
        const tp = ["sheet", "taboos", i];
        if (!isPlainObject(tab)) {
          findings.error(CODES.TYPE, ptr.apply(null, tp), "Each taboo must be an object.");
          return;
        }
        requireField(tab, "text", tp, findings, isNonEmptyString, "a non-empty string");
        if (tab.restrict === undefined) {
          findings.warn(
            WARNINGS.TABOO_ADVISORY_ONLY,
            ptr.apply(null, tp),
            "Taboo has no `restrict` clause: it is advisory-only (voice layer) and cannot be " +
              "hard-gated by the engine. Never write a hard-gate promise on soft-gate data (§6.1)."
          );
        } else {
          validateConditionExpr(tab.restrict, tp.concat("restrict"), findings, 0);
        }
      });
    }
  }

  // triggers — deterministic keyword -> delta
  if (sheet.triggers !== undefined) {
    if (!Array.isArray(sheet.triggers)) {
      findings.error(CODES.TYPE, ptr("sheet", "triggers"), "`triggers` must be an array.");
    } else {
      sheet.triggers.forEach((trg, i) => {
        const gp = ["sheet", "triggers", i];
        if (!isPlainObject(trg)) {
          findings.error(CODES.TYPE, ptr.apply(null, gp), "Each trigger must be an object.");
          return;
        }
        if (!Array.isArray(trg.match) || !trg.match.length || !trg.match.every(isNonEmptyString)) {
          findings.error(
            CODES.TYPE,
            ptr.apply(null, gp.concat("match")),
            "`trigger.match` must be a non-empty array of strings."
          );
        }
      });
    }
  }

  // goals
  if (sheet.goals !== undefined && !Array.isArray(sheet.goals)) {
    findings.error(CODES.TYPE, ptr("sheet", "goals"), "`goals` must be an array.");
  }
}

function validateBody(body, findings, ctx) {
  if (body === undefined || body === null) return; // body is optional in S1 templates
  const path = ["body"];
  if (!isPlainObject(body)) {
    findings.error(CODES.TYPE, ptr("body"), "`body` must be an object.");
    return;
  }

  if (body.abilities !== undefined) {
    if (!isPlainObject(body.abilities)) {
      findings.error(CODES.TYPE, ptr("body", "abilities"), "`abilities` must be an object.");
    } else {
      for (const k of Object.keys(body.abilities)) {
        const kp = ["body", "abilities", k];
        if (ABILITY_KEYS.indexOf(k.toLowerCase()) === -1) {
          findings.error(CODES.UNKNOWN_FIELD, ptr.apply(null, kp), 'Unknown ability "' + k + '".');
          continue;
        }
        const v = body.abilities[k];
        if (!Number.isInteger(v) || v < ABILITY_MIN || v > ABILITY_MAX) {
          findings.error(
            CODES.ABILITY_RANGE,
            ptr.apply(null, kp),
            "Ability scores must be integers " + ABILITY_MIN + ".." + ABILITY_MAX + " (got " + JSON.stringify(v) + ")."
          );
        }
      }
      // §11: "modifiers computed, never stored"
      if ("modifiers" in body.abilities) {
        findings.error(
          CODES.UNKNOWN_FIELD,
          ptr("body", "abilities", "modifiers"),
          "Ability modifiers are computed, never stored (§11)."
        );
      }
    }
  }

  // HP bounds
  if (body.hp !== undefined) {
    const hp = body.hp;
    const hpPath = ["body", "hp"];
    if (!isPlainObject(hp)) {
      findings.error(CODES.TYPE, ptr.apply(null, hpPath), "`hp` must be an object.");
    } else {
      const max = hp.max;
      const cur = hp.current;
      if (!limits.isFiniteNumber(max) || max <= 0) {
        findings.error(CODES.HP_BOUNDS, ptr.apply(null, hpPath.concat("max")), "`hp.max` must be a finite number > 0.");
      }
      if (cur !== undefined) {
        if (!limits.isFiniteNumber(cur)) {
          findings.error(CODES.HP_BOUNDS, ptr.apply(null, hpPath.concat("current")), "`hp.current` must be finite.");
        } else if (cur < 0) {
          findings.error(
            CODES.HP_BOUNDS,
            ptr.apply(null, hpPath.concat("current")),
            "`hp.current` must be >= 0 (0 HP is `downed` per R4)."
          );
        } else if (limits.isFiniteNumber(max) && cur > max) {
          findings.error(
            CODES.HP_BOUNDS,
            ptr.apply(null, hpPath.concat("current")),
            "`hp.current` (" + cur + ") exceeds `hp.max` (" + max + ")."
          );
        }
      }
      if (hp.temp !== undefined && (!limits.isFiniteNumber(hp.temp) || hp.temp < 0)) {
        findings.error(CODES.HP_BOUNDS, ptr.apply(null, hpPath.concat("temp")), "`hp.temp` must be a finite number >= 0.");
      }
    }
  }

  if (body.ac !== undefined && (!limits.isFiniteNumber(body.ac) || body.ac < 0 || body.ac > 40)) {
    findings.error(CODES.TYPE, ptr("body", "ac"), "`ac` must be a finite number 0..40.");
  }

  if (body.conditions !== undefined) {
    if (!Array.isArray(body.conditions)) {
      findings.error(CODES.TYPE, ptr("body", "conditions"), "`conditions` must be an array.");
    } else {
      body.conditions.forEach((c, i) => {
        if (!isNonEmptyString(c) || KNOWN_CONDITIONS.indexOf(c) === -1) {
          findings.error(
            CODES.CONDITION_UNKNOWN,
            ptr("body", "conditions", i),
            'Unknown condition "' + c + '". Known: ' + KNOWN_CONDITIONS.join(", ") + "."
          );
        }
      });
    }
  }

  // resources: referenced by repertoire costs
  const resourceIds = new Set();
  if (body.resources !== undefined) {
    if (!isPlainObject(body.resources)) {
      findings.error(CODES.TYPE, ptr("body", "resources"), "`resources` must be an object.");
    } else {
      for (const k of Object.keys(body.resources)) {
        resourceIds.add(k);
        const v = body.resources[k];
        if (!isPlainObject(v) && !limits.isFiniteNumber(v)) {
          findings.error(
            CODES.TYPE,
            ptr("body", "resources", k),
            "Resource must be a number or an object like { current, max }."
          );
        }
      }
    }
  }
  ctx.resourceIds = resourceIds;

  // saves: a list of proficient abilities, or (§11) a map ability -> total bonus.
  if (body.saves !== undefined) {
    if (isPlainObject(body.saves)) {
      for (const k of Object.keys(body.saves)) {
        if (ABILITY_KEYS.indexOf(k.toLowerCase()) === -1) {
          findings.error(CODES.UNKNOWN_FIELD, ptr("body", "saves", k), 'Unknown ability "' + k + '".');
        } else if (!limits.isFiniteNumber(body.saves[k])) {
          findings.error(CODES.TYPE, ptr("body", "saves", k), "Save bonus must be a finite number (a total bonus, §11).");
        }
      }
    } else if (!Array.isArray(body.saves)) {
      findings.error(CODES.TYPE, ptr("body", "saves"), "`saves` must be an array of abilities or a map of total bonuses.");
    } else {
      body.saves.forEach((s, i) => {
        if (!isNonEmptyString(s) || ABILITY_KEYS.indexOf(String(s).toLowerCase()) === -1) {
          findings.error(CODES.TYPE, ptr("body", "saves", i), 'Save must name an ability (got "' + s + '").');
        }
      });
    }
  }
}

function validateRepertoire(rep, findings, ctx) {
  if (rep === undefined || rep === null) return;
  if (!Array.isArray(rep)) {
    findings.error(CODES.TYPE, ptr("repertoire"), "`repertoire` must be an array.");
    return;
  }
  const ids = new Set();
  rep.forEach((entry, i) => {
    const path = ["repertoire", i];
    if (!isPlainObject(entry)) {
      findings.error(CODES.TYPE, ptr.apply(null, path), "Each repertoire entry must be an object.");
      return;
    }
    const id = requireField(entry, "id", path, findings, isNonEmptyString, "a non-empty string");
    if (id !== undefined) {
      if (ids.has(id)) {
        findings.error(CODES.ID_DUPLICATE, ptr.apply(null, path.concat("id")), 'Duplicate action id "' + id + '".');
      }
      ids.add(id);
      // I7 / §9.1: CoreIntents are non-authorable engine intents.
      if (CORE_INTENTS.indexOf(id) !== -1) {
        findings.error(
          CODES.ID_DUPLICATE,
          ptr.apply(null, path.concat("id")),
          '"' + id + '" is a non-authorable CoreIntent and cannot be redefined (§9.1).'
        );
      }
    }
    if (entry.kind !== undefined && ENTRY_KINDS.indexOf(entry.kind) === -1) {
      findings.error(
        CODES.TYPE,
        ptr.apply(null, path.concat("kind")),
        "`kind` must be one of: " + ENTRY_KINDS.join(", ") + "."
      );
    }
    if (entry.targeting !== undefined) validateTargetSpec(entry.targeting, path.concat("targeting"), findings);
    if (entry.requires !== undefined) validateConditionExpr(entry.requires, path.concat("requires"), findings, 0);
    if (entry.forbids !== undefined) validateConditionExpr(entry.forbids, path.concat("forbids"), findings, 0);

    if (entry.damage !== undefined) {
      const r = parseDice(entry.damage);
      if (!r.ok) {
        findings.error(
          CODES.DICE_INVALID,
          ptr.apply(null, path.concat("damage")),
          "Invalid dice expression: " + r.reason + "."
        );
      }
    }
    if (entry.effects !== undefined) {
      if (!Array.isArray(entry.effects)) {
        findings.error(CODES.TYPE, ptr.apply(null, path.concat("effects")), "`effects` must be an array.");
      } else {
        entry.effects.forEach((eff, ei) => validateEffect(eff, path.concat("effects", ei), findings));
      }
    }
    // cost must reference a declared resource (the missing-resource check)
    if (entry.cost !== undefined && entry.cost !== null) {
      const cp = path.concat("cost");
      if (!isPlainObject(entry.cost)) {
        findings.error(CODES.TYPE, ptr.apply(null, cp), "`cost` must be null or an object.");
      } else {
        const rid = entry.cost.resource;
        if (!isNonEmptyString(rid)) {
          findings.error(CODES.MISSING_FIELD, ptr.apply(null, cp.concat("resource")), "`cost.resource` is required.");
        } else if (ctx.resourceIds && !ctx.resourceIds.has(rid)) {
          findings.error(
            CODES.RESOURCE_MISSING,
            ptr.apply(null, cp.concat("resource")),
            'cost.resource "' + rid + '" is not declared in `body.resources`.'
          );
        }
        if (entry.cost.amount !== undefined && !limits.isFiniteNumber(entry.cost.amount)) {
          findings.error(CODES.TYPE, ptr.apply(null, cp.concat("amount")), "`cost.amount` must be a finite number.");
        }
      }
    }
    if (entry.tags !== undefined && (!Array.isArray(entry.tags) || !entry.tags.every(isNonEmptyString))) {
      findings.error(CODES.TYPE, ptr.apply(null, path.concat("tags")), "`tags` must be an array of strings.");
    }
  });
  ctx.actionIds = ids;
}

function validateMind(mind, findings) {
  if (mind === undefined || mind === null) return;
  if (!isPlainObject(mind)) {
    findings.error(CODES.TYPE, ptr("mind"), "`mind` must be an object.");
    return;
  }
  if (mind.personality !== undefined) {
    if (!isPlainObject(mind.personality)) {
      findings.error(CODES.TYPE, ptr("mind", "personality"), "`personality` must be an object.");
    } else {
      for (const k of Object.keys(mind.personality)) {
        if (["O", "C", "E", "A", "N"].indexOf(k) === -1) {
          findings.error(CODES.UNKNOWN_FIELD, ptr("mind", "personality", k), 'Unknown trait "' + k + '" (expect O,C,E,A,N).');
          continue;
        }
        const v = mind.personality[k];
        if (!limits.isFiniteNumber(v) || v < 0 || v > 1) {
          findings.error(CODES.TYPE, ptr("mind", "personality", k), "Traits must be finite numbers 0..1.");
        }
      }
    }
  }
  if (mind.moralCharacter !== undefined) {
    const v = mind.moralCharacter;
    if (!limits.isFiniteNumber(v) || v < -100 || v > 100) {
      findings.error(CODES.TYPE, ptr("mind", "moralCharacter"), "`moralCharacter` must be a finite number -100..100.");
    }
  }
}

function validateIdentity(identity, findings) {
  if (!isPlainObject(identity)) {
    findings.error(CODES.MISSING_FIELD, ptr("identity"), "`identity` is required and must be an object.");
    return;
  }
  const cid = identity.characterId;
  if (!isNonEmptyString(cid)) {
    findings.error(CODES.MISSING_FIELD, ptr("identity", "characterId"), "`characterId` is required (a stable URN).");
  } else if (!/^urn:[a-z0-9][a-z0-9-]{0,31}:[\x21-\x7e]+$/i.test(cid)) {
    findings.error(
      CODES.CHARACTER_ID_INVALID,
      ptr("identity", "characterId"),
      '`characterId` must be a URN like "urn:persona:author:name" (got "' + cid + '").'
    );
  }
  // instanceId is null in a template, a string in a snapshot (§5.1).
  if (identity.instanceId !== undefined && identity.instanceId !== null && !isNonEmptyString(identity.instanceId)) {
    findings.error(CODES.TYPE, ptr("identity", "instanceId"), "`instanceId` must be null (template) or a string (snapshot).");
  }
}

function validateMeta(meta, findings) {
  if (!isPlainObject(meta)) {
    findings.error(CODES.MISSING_FIELD, ptr("meta"), "`meta` is required and must be an object.");
    return;
  }
  requireField(meta, "name", ["meta"], findings, isNonEmptyString, "a non-empty string");
  fmt.checkContentVersion(meta.contentVersion, findings);
}

/* -------------------------------------------------------------------------- */
/* The entry point                                                            */
/* -------------------------------------------------------------------------- */
function validate(data, options) {
  options = options || {};
  const findings = new Findings();
  const trust = options.trust || limits.DEFAULT_TRUST;

  if (limits.checkTrustMode(trust, findings) === null) {
    return { ok: false, findings: findings.items, errors: findings.errors, warnings: findings.warnings };
  }

  if (!isPlainObject(data)) {
    findings.error(CODES.NOT_OBJECT, "", "A .persona document must be a JSON object.");
    return { ok: false, findings: findings.items, errors: findings.errors, warnings: findings.warnings };
  }

  // Structural limits first — a hostile file should not get deep semantic work.
  limits.enforceSizeBudget(data, trust, findings);
  limits.enforceStructuralLimits(data, trust, findings);

  // Version triple — unknown majors fail closed (I3).
  const formatParsed = fmt.checkFormat(data.format, findings);
  const rulesetParsed = fmt.checkRuleset(data.ruleset, findings);

  // If the version triple is unusable, stop: deeper checks would be meaningless.
  if (!formatParsed || !rulesetParsed) {
    return { ok: false, findings: findings.items, errors: findings.errors, warnings: findings.warnings };
  }

  validateMeta(data.meta, findings);
  validateIdentity(data.identity, findings);

  const ctx = { trust, resourceIds: new Set(), lieIds: new Set(), secretIds: new Set() };
  validateSheet(data.sheet, findings, ctx);
  validateBody(data.body, findings, ctx);
  validateRepertoire(data.repertoire, findings, ctx);
  validateMind(data.mind, findings);

  return {
    ok: findings.ok,
    findings: findings.items,
    errors: findings.errors,
    warnings: findings.warnings,
    format: formatParsed,
    ruleset: rulesetParsed
  };
}

module.exports = {
  validate,
  validateConditionExpr,
  validateTargetSpec,
  validateEffect,
  GATE_TOKENS,
  GATE_CLOCKS,
  DISCLOSURE_MODES,
  KNOWN_CONDITIONS,
  KNOWN_EFFECTS,
  TARGET_KINDS,
  ENTRY_KINDS,
  CORE_INTENTS,
  ABILITY_KEYS
};
