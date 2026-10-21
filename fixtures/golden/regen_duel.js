/* Regenerate fixtures/golden/duel.transcript.json from duel_setup.js.

   Run ONLY for a deliberate, reviewed change to combat mechanics or to the
   persona serialization shape (the manifest embeds each actor's snapshot).
   A diff in `transcript` means mechanics changed — say so in the commit.

   Usage:  node fixtures/golden/regen_duel.js */
"use strict";

const fs = require("fs");
const path = require("path");
const { buildDuel } = require("./duel_setup.js");

const MAX_ROUNDS = 40; // matches tests/test_encounter.js

const { encounter } = buildDuel();
const manifest = encounter.manifest(); // capture initial snapshots BEFORE running
encounter.run(MAX_ROUNDS);

const out = { manifest, transcript: encounter.transcript, status: encounter.status, rounds: encounter.round };
const file = path.join(__dirname, "duel.transcript.json");
fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n", "utf8");
console.log("wrote " + path.relative(process.cwd(), file) + " — " + out.status + " after " + out.rounds + " rounds, " +
  out.transcript.length + " transcript entries");
