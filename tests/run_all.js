/* ============================================================================
   tests/run_all.js — run every suite in the repo and report an honest total
   ============================================================================

   CLAUDE.md: "Tests first, and never claim green without running them."
   This aggregator exists so that claim is one command, not nine.

   It shells out to each suite as its own process (they are standalone scripts
   with their own exit codes), parses the "N passed, M failed" line, and exits
   non-zero if ANY suite fails or if a suite that should exist cannot be run.

   Suites that legitimately cannot run in this environment (e.g. the jsdom demo
   suites without jsdom installed) are reported as SKIPPED with the reason —
   never silently counted as passing.

   Usage:  node tests/run_all.js
   ============================================================================ */

"use strict";

const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");

const GROUPS = [
  { name: "legacy (the shipped mind)", dir: path.join(ROOT, "legacy", "tests"), required: true },
  { name: "engine (src/)", dir: path.join(ROOT, "tests"), required: true },
  { name: "tools (benchmarks)", dir: path.join(ROOT, "tools", "tests"), required: false },
  { name: "demo (jsdom)", dir: path.join(ROOT, "demo", "tests"), required: false, needsJsdom: true }
];

function jsdomAvailable() {
  try {
    require.resolve("jsdom");
    return true;
  } catch (e) {
    return false;
  }
}

function listSuites(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("test_") && f.endsWith(".js"))
    .sort()
    .map((f) => path.join(dir, f));
}

let totalPassed = 0;
let totalFailed = 0;
let hardFailure = false;
const skipped = [];

for (const group of GROUPS) {
  const suites = listSuites(group.dir);
  if (!suites.length) {
    if (group.required) {
      console.log("\n## " + group.name + "\n  MISSING — expected suites in " + group.dir);
      hardFailure = true;
    } else {
      skipped.push(group.name + " (no suites present on this branch)");
    }
    continue;
  }
  if (group.needsJsdom && !jsdomAvailable()) {
    skipped.push(group.name + " (" + suites.length + " suites — jsdom not installed)");
    continue;
  }

  console.log("\n## " + group.name);
  for (const suite of suites) {
    const res = spawnSync(process.execPath, [suite], { encoding: "utf8", cwd: ROOT });
    const out = (res.stdout || "") + (res.stderr || "");
    const m = /(\d+) passed, (\d+) failed/.exec(out);
    const rel = path.relative(ROOT, suite).replace(/\\/g, "/");
    if (!m) {
      console.log("  ERROR  " + rel + " — no result line (exit " + res.status + ")");
      const tail = out.trim().split("\n").slice(-3).join("\n    ");
      if (tail) console.log("    " + tail);
      hardFailure = true;
      continue;
    }
    const passed = +m[1];
    const failed = +m[2];
    totalPassed += passed;
    totalFailed += failed;
    console.log(
      "  " + (failed || res.status !== 0 ? "FAIL " : "ok   ") + rel + " — " + passed + " passed, " + failed + " failed"
    );
    if (res.status !== 0) hardFailure = true;
  }
}

console.log("\n" + "=".repeat(60));
console.log("TOTAL: " + totalPassed + " passed, " + totalFailed + " failed");
if (skipped.length) {
  console.log("\nSKIPPED (not counted as passing):");
  for (const s of skipped) console.log("  - " + s);
}
console.log("=".repeat(60));

process.exit(totalFailed > 0 || hardFailure ? 1 : 0);
