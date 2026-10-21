/* ============================================================================
   commit.js — the commit pipeline (spec §10.4; invariants I1, I6).

     verdict = judge.resolve(attempt)      // mechanical only (judge.js)
     diff    = commitAtomically(verdict)   // <-- world + bodies mutate exactly once
     facts   = renderFacts(diff)           // canonical, POST-commit truths
     stimuli = bridge.deriveStimuli(diff)  // exactly once (bridge.js)
     minds.apply(stimuli)                   // every touched mind reacts

   commitAtomically applies a Verdict's costs + effects to bodies/world and
   returns the body diffs the bridge consumes. It never touches a mind. Facts
   are rendered from the ACTUAL diff — the engine never narrates what didn't
   happen (§10.3), so a missed swing produces no wound in the record.
   ============================================================================ */
"use strict";

// world: { bodyOf(id), setFlag(flag,value)?, spendResource(actorId,resource,delta)?,
//          setCooldown(actorId,actionId,duration)? }
function applyCost(cost, world) {
  if (cost.type === "resource" && typeof world.spendResource === "function") {
    world.spendResource(cost.actorId, cost.resource, cost.delta);
  } else if (cost.type === "cooldown" && typeof world.setCooldown === "function") {
    world.setCooldown(cost.actorId, cost.actionId, cost.duration);
  }
}

function applyEffect(eff, targetId, world) {
  switch (eff.type) {
    case "damage": {
      if (targetId == null) return null;
      const diff = world.bodyOf(targetId).applyDamage(eff.amount, eff.damageType, eff.actorId);
      diff.targetId = targetId;
      return diff;
    }
    case "heal": {
      if (targetId == null) return null;
      const diff = world.bodyOf(targetId).heal(eff.amount, eff.actorId);
      diff.targetId = targetId;
      return diff;
    }
    case "condition": {
      if (targetId == null) return null;
      const diff = world.bodyOf(targetId).addCondition(eff.condition || eff.name, eff.actorId);
      diff.targetId = targetId;
      return diff;
    }
    case "environment.flag":
      if (typeof world.setFlag === "function") world.setFlag(eff.flag, eff.value != null ? eff.value : true);
      return { kind: "world", flag: eff.flag, value: eff.value != null ? eff.value : true, targetId: null };
    default:
      return null; // unknown effect: mechanically inert, never throws into a turn
  }
}

// Atomic commit: all costs, then all outcome effects. Returns { diffs } — the
// body/world diffs, each tagged with targetId for downstream stimulus routing.
function commitAtomically(verdict, world) {
  const diffs = [];
  if (!verdict || verdict.status !== "resolved") return { diffs };
  for (const c of verdict.costs || []) applyCost(c, world);
  for (const oc of verdict.outcomes || []) {
    for (const eff of oc.effects || []) {
      const d = applyEffect(eff, oc.targetId, world);
      if (d) diffs.push(d);
    }
  }
  return { diffs };
}

// Post-commit canonical facts, rendered from the real diffs only.
function renderFacts(diffs) {
  const facts = [];
  for (const d of diffs || []) {
    if (d.kind === "damage") {
      const who = d.actorId || "someone";
      let line = `${who} hits ${d.targetId} for ${d.hpBefore - d.hpAfter} (${d.targetId} at ${d.hpAfter}/${d.maxHp})`;
      if (d.newlyDowned) line += `; ${d.targetId} goes down`;
      facts.push(line);
    } else if (d.kind === "heal" && d.amount > 0) {
      facts.push(`${d.targetId} recovers ${d.hpAfter - d.hpBefore} (${d.hpAfter}/${d.maxHp})`);
    } else if (d.kind === "condition" && (d.conditionsAdded || []).length) {
      facts.push(`${d.targetId} is now ${d.conditionsAdded.join(", ")}`);
    } else if (d.kind === "world") {
      facts.push(`flag ${d.flag} = ${d.value}`);
    }
  }
  return facts;
}

module.exports = { commitAtomically, applyEffect, renderFacts };
