/* ============================================================================
   judge.js — the default d20 Judge (spec §10, rulings D4/D5, invariants I1/I6).

   The ONE host-owned resolver. Personas bring intents; the Judge issues the
   only verdict (P2, D4). It is MECHANICAL ONLY: it reads bodies + repertoires,
   rolls dice through the injected seeded rng, and emits a typed Verdict of
   effects. It is handed NO mind and has no way to reach one (I1). It never
   commits and never narrates — commit + fact rendering + stimulus derivation
   happen downstream (§10.4). Quarantined and fully replaceable: any function
   honoring resolve(attempt, ctx) -> Verdict can stand in (P4).

   Verdict (§10.3):
     { resolutionId, status: "resolved"|"invalid"|"cancelled",
       costs: Effect[],
       outcomes: [ { targetId?, result: "critical"|"success"|"partial"|"failure",
                     rolls: RollRecord[], effects: Effect[] } ] }
   Death saves are NOT here (R4) — an optional helper offers them separately.
   ============================================================================ */
"use strict";

const { rollDice } = require("./dice.js");
const { targetsSatisfy } = require("./condition.js");
const { isOffensive, CORE_INTENTS } = require("./repertoire.js");

const ID = "persona-core.d20";
const VERSION = "1.0.0";

// Re-resolve the action from its authoritative registry AT resolution time
// (§10.2): guards accidental drift, keeps replay logs compact.
function reResolve(actionRef, actor, ctx) {
  if (!actionRef) return null;
  if (actionRef.registry === "host") return ctx.hostRegistry ? ctx.hostRegistry[actionRef.actionId] || null : null;
  // "persona" (default): the actor's repertoire, incl. non-authorable CoreIntents.
  if (actor.repertoire && typeof actor.repertoire.get === "function") {
    const a = actor.repertoire.get(actionRef.actionId);
    if (a) return a;
  }
  return CORE_INTENTS[actionRef.actionId] || null;
}

function candidatesFor(ctx, selfId) {
  return Object.keys(ctx.actors).filter(id => id !== selfId).map(id => {
    const a = ctx.actors[id];
    return {
      id, kind: "entity", tags: a.tags || [],
      downed: a.body && a.body.hasCondition("downed"),
      yielded: a.body && a.body.hasCondition("yielded")
    };
  });
}

// The damage effect of an action: an explicit `damage` effect, else the .pfile
// entry-level shorthand (`damage: "1d6+STR"`, optional `damageType`).
function damageEffect(action) {
  const eff = (action.effects || []).find(e => e && e.type === "damage");
  if (eff) return eff;
  return typeof action.damage === "string" ? { type: "damage", amount: action.damage, damageType: action.damageType || null } : null;
}
function hasDamage(action) { return !!damageEffect(action); }

// Resolve a utility/self effect: pass through, attribute the source, roll any
// dice-valued amount. No adjudication of hits — those are the attack path.
function resolveUtilityEffect(eff, actorId, actor, rng) {
  const out = Object.assign({}, eff, { actorId: actorId });
  if (typeof eff.amount === "string") {
    const r = rollDice(eff.amount, { modifier: (a) => actor.body ? actor.body.modifier(a) : 0 }, rng);
    if (r) out.amount = r.total;
  }
  return out;
}

function invalid(resolutionId, reason) {
  return { resolutionId, status: "invalid", reason, costs: [], outcomes: [] };
}

// resolve(attempt, ctx). ctx = { actors: { id: { body, repertoire, tags? } },
// rng, hostRegistry? }. NOTE: ctx carries NO minds — the Judge cannot react.
function resolve(attempt, ctx) {
  const rng = ctx.rng || Math.random;
  const d20 = () => 1 + Math.floor(rng() * 20);
  const rid = (attempt.attemptId || "attempt") + ":v";

  const actor = ctx.actors && ctx.actors[attempt.actorId];
  if (!actor) return invalid(rid, "unknown actor: " + attempt.actorId);
  const action = reResolve(attempt.actionRef, actor, ctx);
  if (!action) return invalid(rid, "unknown action: " + (attempt.actionRef && attempt.actionRef.actionId));

  const candidates = candidatesFor(ctx, attempt.actorId);
  if (!targetsSatisfy(action.targeting, attempt.targetIds, candidates)) return invalid(rid, "TargetSpec unsatisfied");

  const costs = [];
  if (action.cost) costs.push({ type: "resource", resource: action.cost.resource, delta: -(action.cost.amount || 0), actorId: attempt.actorId });
  if (action.cooldown) costs.push({ type: "cooldown", actionId: action.id, actorId: attempt.actorId, duration: action.cooldown });

  const offensive = isOffensive(action) || hasDamage(action);
  const outcomes = [];
  const targets = (attempt.targetIds && attempt.targetIds.length) ? attempt.targetIds : [null];

  for (const tid of targets) {
    if (offensive && tid) {
      const target = ctx.actors[tid];
      if (!target) { outcomes.push({ targetId: tid, result: "failure", rolls: [], effects: [] }); continue; }
      const ability = action.toHit || action.ability || "str";   // .pfile: toHit
      const raw = d20();
      const mod = (actor.body.proficiency || 0) + actor.body.modifier(ability);
      const total = raw + mod;
      const crit = raw === 20, fumble = raw === 1;
      const ac = target.body.ac;
      const hit = crit || (!fumble && total >= ac);
      const rolls = [{ kind: "attack", die: 20, raw, modifier: mod, total, vs: { ac }, crit, fumble }];
      let result = "failure", effects = [];
      if (hit) {
        const dmg = damageEffect(action);
        const roll = dmg ? rollDice(String(dmg.amount), { modifier: (a) => actor.body.modifier(a) }, rng, { crit }) : { total: 0, rolls: [] };
        rolls.push({ kind: "damage", expr: dmg ? dmg.amount : null, amount: roll.total, dice: roll.rolls, crit });
        result = crit ? "critical" : "success";
        effects = [{ type: "damage", amount: roll.total, damageType: dmg ? (dmg.damageType || null) : null, actorId: attempt.actorId }];
      }
      outcomes.push({ targetId: tid, result, rolls, effects });
    } else {
      const effects = (action.effects || []).map(e => resolveUtilityEffect(e, attempt.actorId, actor, rng));
      outcomes.push({ targetId: tid, result: "success", rolls: [], effects });
    }
  }

  return { resolutionId: rid, status: "resolved", costs, outcomes };
}

// The default Judge. Replace by injecting any object with the same shape (P4).
const defaultJudge = { id: ID, version: VERSION, resolve };

module.exports = { defaultJudge, resolve, reResolve, ID, VERSION };
