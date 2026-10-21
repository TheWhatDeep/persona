/* Minimal zero-dependency test harness, matching the legacy suites' output shape
   ("N passed, M failed") so the repo-wide verification command stays uniform. */
"use strict";

function createSuite(label) {
  let passed = 0;
  let failed = 0;

  function ok(name, cond, detail) {
    if (cond) {
      passed++;
      console.log("PASS  " + name);
    } else {
      failed++;
      console.log("FAIL  " + name + (detail ? " — " + detail : ""));
    }
  }

  function eq(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    ok(name, a === e, a === e ? null : "expected " + e + ", got " + a);
  }

  function throws(name, fn, predicate) {
    let threw = false;
    let err = null;
    try {
      fn();
    } catch (e) {
      threw = true;
      err = e;
    }
    if (!threw) {
      ok(name, false, "expected a throw, got none");
      return;
    }
    ok(name, predicate ? !!predicate(err) : true, err && err.message);
  }

  function done() {
    console.log("");
    console.log(passed + " passed, " + failed + " failed");
    if (failed) process.exit(1);
  }

  if (label) console.log("=== " + label + " ===");
  return { ok, eq, throws, done, counts: () => ({ passed, failed }) };
}

// Flat, module-level form used by the S2+ suites: `check(name, cond, detail)`,
// `throws(name, fn, pred)`, then `summary()` once at the end. Same output shape.
const flat = createSuite();

function summary() {
  const c = flat.counts();
  console.log("\n" + c.passed + " passed, " + c.failed + " failed");
  process.exitCode = c.failed ? 1 : 0;
  return { pass: c.passed, fail: c.failed };
}

module.exports = { createSuite, check: flat.ok, throws: flat.throws, summary };
