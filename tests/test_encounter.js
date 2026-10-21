const fs = require("fs");
const path = require("path");
const { Persona } = require("../src/persona.js");
const { Encounter } = require("../src/encounter.js");
const { buildDuel, combatant } = require("../fixtures/golden/duel_setup.js");
const { check, summary } = require("./_harness.js");

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (typeof a !== "object") return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

const golden = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "fixtures", "golden", "duel.transcript.json"), "utf8"));

/* ---- en1: the duel reproduces the checked-in golden transcript ---- */
{
  const { encounter } = buildDuel();
  encounter.run(40);
  check("en1 status matches golden", encounter.status === golden.status && encounter.round === golden.rounds);
  check("en1 transcript matches golden byte-for-byte (semantic)", deepEqual(encounter.transcript, golden.transcript),
    "transcript diverged from golden");
  const last = encounter.transcript[encounter.transcript.length - 1];
  check("en1 ends with a downing blow (R4: downed, not dead)",
    last.state.some(s => s.hp === 0 && s.conditions.indexOf("downed") !== -1 && s.conditions.indexOf("dead") === -1));
}

/* ---- en2: I5 — an identical ReplayManifest replays to an identical transcript ---- */
{
  const { transcript: replayed } = Encounter.replay(golden.manifest, { maxRounds: 40 });
  check("en2 replay reproduces the mechanical transcript", deepEqual(replayed, golden.transcript),
    "replay diverged — determinism broken");
}

/* ---- en3: I1 — the encounter hands the Judge no mind ---- */
{
  const { encounter } = buildDuel();
  const ctx = encounter._judgeCtx();
  check("en3 judge ctx actors have bodies + repertoires", Object.values(ctx.actors).every(a => a.body && a.repertoire));
  check("en3 judge ctx actors carry NO mind", Object.values(ctx.actors).every(a => a.mind === undefined));
}

/* ---- en4: I6 — the loser's mind reacted exactly once, via the bridge ---- */
{
  const { encounter, actors } = buildDuel();
  encounter.run(40);
  const guard = actors.find(a => a.instanceId === "Guard");   // the one who goes down
  check("en4 downed mind felt pain (bridge applied harm)", guard.mind.needs.pain > 0, guard.mind.needs.pain);
  check("en4 downed mind logged the violence + the down",
    guard.mind.ledger.some(e => e.kind === "violence_received") && guard.mind.ledger.some(e => e.kind === "downed"));
  check("en4 harm attributed to the attacker in the relationship map",
    guard.mind.relationshipFor("Raider").trust < 30, guard.mind.relationshipFor("Raider").trust);
}

/* ---- en5: the no-progress rule suspends a stalemate ---- */
{
  // Two UN-primed combatants: nothing pressing -> both hold every round -> no
  // state change -> suspend after noProgressRounds.
  const calm = (name, urn) => {
    const doc = combatant(name, {}, urn);
    doc.mind = { personality: {}, moralCharacter: 0, config: {}, state: null }; // no anger, neutral morality
    return Persona.from(doc, { instanceId: name, seed: 1 });
  };
  const enc = new Encounter({ actors: [calm("A", "urn:persona:demo:a"), calm("B", "urn:persona:demo:b")], seed: 5, noProgressRounds: 3 });
  enc.run(40);
  check("en5 stalemate suspends (no-progress rule)", enc.status === "suspended", enc.status);
  check("en5 suspended before the round cap", enc.round < 40 && enc.round >= 3, "rounds=" + enc.round);
  check("en5 both actors still standing", enc.transcript[enc.transcript.length - 1].state.every(s => s.hp > 0));
}

/* ---- en6: P5 — one psychology drives the sword (fight stance came from state) ---- */
{
  const { encounter } = buildDuel();
  encounter.runRound();
  check("en6 primed hostility yields the fight stance", encounter.transcript.every(t => t.stance === "fight"));
  check("en6 the chosen intent was the offensive strike", encounter.transcript[0].intent.actionId === "strike");
}

summary();
