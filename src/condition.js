/* ============================================================================
   condition.js — ConditionExpr + TargetSpec EVALUATION (spec §6.1, §9.1,
   rulings #7/#14).

   A ConditionExpr is `{ all: [...] }` / `{ any: [...] }` (explicitly nested) or
   a single leaf predicate. It is evaluated against the NORMALIZED AUTHORITATIVE
   ATTEMPT (post registry lookup) and world context — never against
   model-authored text (§6.1). Used by taboos (restrict), repertoire
   requires/forbids, and the usability filter.

   STRUCTURAL validation lives in src/validate.js (validateConditionExpr /
   validateTargetSpec), which takes its leaf whitelist from LEAF_KEYS here — one
   vocabulary for validator and evaluator. Anything else fails closed.

     { actionIn: ["accept","pick_up"] }    the attempt's actionId is in the list
     { targetHasAnyTag: ["key"] }          some target carries one of these tags
     { targetHasAllTags: ["locked"] }      every target carries all of these tags
     { hostPredicate: "door.exists" }      host-registered predicate id
     { actorHasCondition: "frightened" }   the actor's body has this condition
     { targetHasCondition: "downed" }      some target has this condition
     { flagSet: "door_barred" }            a host/world flag is set
     { resourceAtLeast: {id, amount} }     the actor holds >= amount of a resource
   ============================================================================ */
"use strict";

const LEAF_KEYS = [
  "actionIn", "targetHasAnyTag", "targetHasAllTags", "hostPredicate",
  "actorHasCondition", "targetHasCondition", "flagSet", "resourceAtLeast"
];

function leafKey(leaf) {
  const keys = Object.keys(leaf || {}).filter(k => LEAF_KEYS.indexOf(k) !== -1);
  return keys.length === 1 ? keys[0] : null;
}

// A target has a condition if it lists it in `conditions`, or (for scene
// candidates) carries the boolean flag of the same name (downed/yielded).
function targetHas(t, cond) {
  if (!t) return false;
  if (Array.isArray(t.conditions) && t.conditions.indexOf(cond) !== -1) return true;
  return t[cond] === true;
}

// Evaluate a ConditionExpr against ctx = { attempt:{actionId,targetIds},
// targets:[{id,tags,conditions?}], self:{body,mind}, host:{predicates:{id:fn},
// flags:{id:bool}} }. An empty/absent expr passes. Unknown leaves fail closed.
function evalCondition(expr, ctx) {
  if (expr == null) return true;
  if (typeof expr !== "object") return false;
  if (Array.isArray(expr.all)) return expr.all.every(e => evalCondition(e, ctx));
  if (Array.isArray(expr.any)) return expr.any.some(e => evalCondition(e, ctx));
  return evalLeaf(expr, ctx);
}

function evalLeaf(leaf, ctx) {
  const targets = (ctx && ctx.targets) || [];
  const host = (ctx && ctx.host) || {};
  const body = ctx && ctx.self && ctx.self.body;
  switch (leafKey(leaf)) {
    case "hostPredicate": {
      const p = host.predicates && host.predicates[leaf.hostPredicate];
      return typeof p === "function" ? !!p(ctx) : false;   // missing predicate = false (fail closed)
    }
    case "actionIn":
      return leaf.actionIn.indexOf(ctx && ctx.attempt && ctx.attempt.actionId) !== -1;
    case "targetHasAnyTag":
      return targets.some(t => (t.tags || []).some(tag => leaf.targetHasAnyTag.indexOf(tag) !== -1));
    case "targetHasAllTags":
      return targets.length > 0 && targets.every(t => leaf.targetHasAllTags.every(tag => (t.tags || []).indexOf(tag) !== -1));
    case "actorHasCondition":
      return !!(body && body.hasCondition(leaf.actorHasCondition));
    case "targetHasCondition":
      return targets.some(t => targetHas(t, leaf.targetHasCondition));
    case "flagSet":
      return !!(host.flags && host.flags[leaf.flagSet]);
    case "resourceAtLeast": {
      const r = body && body.resources && body.resources[leaf.resourceAtLeast.id];
      return !!r && r.current >= leaf.resourceAtLeast.amount;
    }
    default:
      return false;
  }
}

/* ---- TargetSpec (§9.1) ---------------------------------------------------- */
// { kind: self|entity|item|location, min, max, range?, filters?:[tag] }

// Does a chosen set of targetIds satisfy the spec against the candidate pool?
// candidates: [{ id, kind?, tags?:[] }]. self-targeting needs no candidates.
function targetsSatisfy(spec, targetIds, candidates) {
  spec = spec || { kind: "self", min: 0, max: 0 };
  targetIds = targetIds || [];
  const min = spec.min != null ? spec.min : (spec.kind === "self" ? 0 : 1);
  const max = spec.max != null ? spec.max : min;
  if (targetIds.length < min || targetIds.length > max) return false;
  if (spec.kind === "self") return targetIds.length === 0 || (targetIds.length === 1);
  const byId = {};
  for (const c of (candidates || [])) byId[c.id] = c;
  for (const id of targetIds) {
    const t = byId[id];
    if (!t) return false;
    if (spec.kind && t.kind && t.kind !== spec.kind) return false;
    if (spec.filters && spec.filters.length) {
      const tags = t.tags || [];
      if (!spec.filters.every(f => tags.indexOf(f) !== -1)) return false;
    }
  }
  return true;
}

module.exports = { LEAF_KEYS, evalCondition, targetsSatisfy };
