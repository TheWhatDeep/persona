const fs = require("fs");
const path = require("path");
const { Persona } = require("../src/persona.js");
const { expiryIn } = require("../src/clock.js");
const { check, summary } = require("./_harness.js");

const template = () => JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "fixtures", "valid", "maren.pfile"), "utf8"));

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (typeof a !== "object") return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

/* ---- e1: instantiation builds a real runtime envelope ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-A", seed: 1, sessionId: "S1" });
  const rt = p.toJSON().runtime;
  check("e1 clock present with four domains",
    rt.clock && rt.clock.turn === 0 && rt.clock.round === 0 && rt.clock.elapsedHours === 0 && rt.clock.sessionId === "S1");
  check("e1 empty cooldowns/effects/disclosures", Object.keys(rt.cooldowns).length === 0 &&
    rt.activeEffects.length === 0 && Object.keys(rt.disclosures).length === 0);
  check("e1 rng serialized (mulberry32)", rt.rng.algorithm === "mulberry32" && Number.isFinite(rt.rng.state));
}

/* ---- e2: rng stream survives round-trip as an exact continuation (I5 piece) ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-A", seed: 123 });
  p.rng(); p.rng(); p.rng();                 // advance the stream
  const snap = p.toJSON();                    // captures state-after-3
  const contLive = [p.rng(), p.rng()];        // original continues
  const p2 = Persona.from(snap);              // restores state-after-3
  const contRestored = [p2.rng(), p2.rng()];
  check("e2 restored rng reproduces the continuation",
    contLive.join(",") === contRestored.join(","), contLive + " vs " + contRestored);
}

/* ---- e3: host-provided (non-serializable) rng is recorded honestly ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-H", rng: () => 0.5 });
  check("e3 host rng marked host-provided", p.toJSON().runtime.rng.algorithm === "host-provided");
}

/* ---- e4: effects / cooldowns / disclosures round-trip losslessly (I3) ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-C", seed: 7, sessionId: "S1" });
  p.addEffect({ id: "bless", type: "ac_bonus", amount: 2 }, expiryIn(p.clock, "turn", 2));
  p.addEffect({ id: "curse", type: "hex" }, expiryIn(p.clock, "hours", 3));
  p.addEffect({ id: "ward", type: "ward" }, expiryIn(p.clock, "session"));
  p.setCooldown("bar_door", expiryIn(p.clock, "round", 1));
  p.discloseTo("S3", "player", { revealed: true, turn: 0 });

  const snap = p.toJSON();
  const p2 = Persona.from(snap);
  check("e4 effects restored", p2.runtime.activeEffects.length === 3);
  check("e4 cooldown restored", p2.cooldownActive("bar_door"));
  check("e4 disclosure restored (per-audience)", p2.isDisclosedTo("S3", "player"));
  check("e4 disclosure is per-listener", !p2.isDisclosedTo("S3", "someone-else"));
  check("e4 populated-runtime round-trip is a fixpoint", deepEqual(snap, p2.toJSON()));
}

/* ---- e5: advanceTime expires hour windows, drifts the mind, leaves turn/round ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-D", seed: 7, sessionId: "S1" });
  p.addEffect({ id: "bless", type: "ac_bonus" }, expiryIn(p.clock, "turn", 2));   // turn@2
  p.addEffect({ id: "curse", type: "hex" }, expiryIn(p.clock, "hours", 3));       // hours@3
  p.addEffect({ id: "ward", type: "ward" }, expiryIn(p.clock, "session"));        // session S1
  const hunger0 = p.mind.needs.hunger;

  p.advanceTime(4); // elapsedHours 0 -> 4 (> 3)

  check("e5 hour-clocked effect expired", !p.runtime.activeEffects.some(e => e.id === "curse"));
  check("e5 turn-clocked effect survives (turn clock untouched)",
    p.runtime.activeEffects.some(e => e.id === "bless"));
  check("e5 session-clocked effect survives (same session)",
    p.runtime.activeEffects.some(e => e.id === "ward"));
  check("e5 advanceTime did NOT touch turn/round", p.clock.turn === 0 && p.clock.round === 0);
  check("e5 clock advanced hours", p.clock.elapsedHours === 4);
  check("e5 mind drifted (hunger climbed)", p.mind.needs.hunger > hunger0);
}

/* ---- e6: discrete clocks expire their own windows ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-E", seed: 7 });
  p.addEffect({ id: "bless" }, expiryIn(p.clock, "turn", 2));
  p.setCooldown("bar_door", expiryIn(p.clock, "round", 1));
  p.tickTurn(); p.tickTurn();                 // turn -> 2
  check("e6 turn-clocked effect expired at target", !p.runtime.activeEffects.some(e => e.id === "bless"));
  check("e6 round cooldown still active before its round elapses (round still 0)",
    p.clock.round === 0 && p.cooldownActive("bar_door"));
  p.tickRound();                              // round -> 1
  check("e6 round-clocked cooldown expired", !p.cooldownActive("bar_door"));
}

/* ---- e7: session-clocked windows expire on session roll ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-F", seed: 7, sessionId: "S1" });
  p.addEffect({ id: "ward" }, expiryIn(p.clock, "session"));
  check("e7 session effect live in its session", p.runtime.activeEffects.some(e => e.id === "ward"));
  p.startSession("S2");
  check("e7 session effect expired after roll", !p.runtime.activeEffects.some(e => e.id === "ward"));
  check("e7 round reset on new session", p.clock.round === 0 && p.clock.sessionId === "S2");
}

/* ---- e8: disclosure remap table on reload (unresolved-tolerant) ---- */
{
  const p = Persona.from(template(), { instanceId: "inst-G", seed: 7 });
  p.discloseTo("S3", "old-listener", { revealed: true });
  const snap = p.toJSON();
  const p2 = Persona.from(snap, { remap: { "old-listener": "new-listener" } });
  check("e8 remapped listener resolves", p2.isDisclosedTo("S3", "new-listener"));
  check("e8 old key gone after remap", !p2.isDisclosedTo("S3", "old-listener"));
}

summary();
