/* ============================================================================
   Compatibility shim (D1 rename). The mind organ moved to ../src/mind.js and
   the class was renamed NPCMind -> Mind. This re-export keeps the shipped
   legacy suites (which require ../npc_mind.js and use NPCMind) and
   tone_calibration.js resolving unchanged. `NPCMind` remains an alias for
   `Mind` in the re-exported api. See docs/MIGRATION.md.
   ============================================================================ */
"use strict";
module.exports = require("../src/mind.js");
