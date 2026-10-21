/* Shared, deterministic two-actor duel used by both the golden generator and
   the encounter test — so the checked-in transcript can never drift from the
   scenario that produces it. Aggression is baked into the mind organ (initial
   anger + a hostility-tier moralCharacter) so both combatants take the fight
   stance; no post-construction mutation, so the initial snapshot is faithful. */
"use strict";

const { Persona } = require("../../src/persona.js");
const { Encounter } = require("../../src/encounter.js");

function combatant(name, body, urn) {
  return {
    format: "twd.persona/1", ruleset: "persona-core/1.0.0",
    meta: { name, contentVersion: "1.0.0" },
    identity: { characterId: urn, instanceId: name },
    sheet: { name, disclosure: "hybrid" },
    body: Object.assign({ abilities: { STR: 15, DEX: 12, CON: 13, INT: 10, WIS: 10, CHA: 10 },
      hp: { current: 12, max: 12, temp: 0 }, ac: 12, speed: 30, proficiency: 2, saves: {}, skills: {}, conditions: [], resources: {} }, body),
    repertoire: [{ id: "strike", kind: "attack", targeting: { kind: "entity", min: 1, max: 1 },
      effects: [{ type: "damage", amount: "1d6+STR", damageType: "slashing" }], tags: ["offensive", "attack", "weapon"] }],
    mind: { personality: { C: 0.5, N: 0.5 }, moralCharacter: -60, config: { emotions: { anger: 75 } }, state: null },
    runtime: null
  };
}

const JUDGE_SEED = 3;

function buildDuel() {
  const guard = Persona.from(combatant("Guard", { ac: 12 }, "urn:persona:demo:guard"), { instanceId: "Guard", seed: 100 });
  const raider = Persona.from(combatant("Raider",
    { abilities: { STR: 16, DEX: 12, CON: 12, INT: 10, WIS: 10, CHA: 10 }, hp: { current: 10, max: 10, temp: 0 }, ac: 11 },
    "urn:persona:demo:raider"), { instanceId: "Raider", seed: 200 });
  const encounter = new Encounter({ actors: [guard, raider], seed: JUDGE_SEED, noProgressRounds: 3 });
  return { encounter, actors: [guard, raider], seed: JUDGE_SEED };
}

module.exports = { buildDuel, combatant, JUDGE_SEED };
