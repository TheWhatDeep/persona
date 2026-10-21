/* ============================================================================
   Persona quickstart (load → validate → instantiate → decide → serialize).
   Run:  node examples/quickstart.js

   The full §12.4 quickstart is load → validate → act → resolve → commit →
   serialize and is the S7 deliverable. This shows the deterministic layers
   that exist today, and works identically in Node and the browser (the
   modules are zero-dependency).
   ============================================================================ */
"use strict";

const path = require("path");
const { Persona, validate, format } = require("../src/persona.js");

// 1. LOAD a .pfile document (here, the shipped Maren fixture).
const file = path.join(__dirname, "..", "fixtures", "valid", "maren" + format.FILE_EXTENSION);
const doc = JSON.parse(require("fs").readFileSync(file, "utf8"));

// 2. VALIDATE before instantiating (never throws; returns coded findings).
const report = validate(doc, { trust: "local-authored" });
console.log("valid       :", report.ok, "|", report.errors.length, "errors,", report.warnings.length, "warnings");
if (!report.ok) process.exit(1);

// 3. INSTANTIATE. A template (instanceId:null) becomes a living instance with
//    an instanceId and a runtime envelope. A seed makes the rng replayable.
//    (Persona.load(file, opts) does steps 1–3 in one call, failing closed.)
const maren = Persona.from(doc, { trust: "local-authored", seed: 7 });
console.log("format      :", maren.format);
console.log("characterId :", maren.characterId);
console.log("instanceId  :", maren.instanceId);
console.log("mind        :", maren.mind.name,
  "| composure", maren.mind.composureLabel(),
  "| moral tier", maren.mind.moralTier());
console.log("body        :", maren.body.hp.current + "/" + maren.body.hp.max, "HP, AC", maren.body.ac);

// 4. DECIDE — deterministic, zero-AI stance + intent selection (§9, P5).
const stance = maren.combatStance();
console.log("stance      :", stance.stance);
const intent = maren.chooseIntent({
  candidates: [{ id: "oak_door", kind: "entity", tags: ["door"] }],
  host: { predicates: { "door.exists": () => true } }
});
console.log("intent      :", JSON.stringify(intent));

// 5. SERIALIZE back to a portable snapshot — semantically lossless (I3),
//    namespaced unknown fields preserved.
const snapshot = maren.serialize();
console.log("round-trips :", Persona.from(snapshot, { trust: "local-authored" }).instanceId === maren.instanceId);
console.log("kept unknown:", JSON.stringify(snapshot["x-authoring"]));
