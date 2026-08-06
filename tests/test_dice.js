/* ============================================================================
   tests/test_dice.js - the bounded dice grammar (spec 12.1), a security boundary
   ============================================================================ */
"use strict";

const path = require("path");
const { createSuite } = require(path.join(__dirname, "_harness.js"));
const { parseDice, isValidDice, LEGAL_DICE, MAX_COUNT } = require(path.join(__dirname, "..", "src", "dice.js"));

const t = createSuite("dice grammar");

// --- accepts the grammar --------------------------------------------------
t.ok("d1 simple dice", isValidDice("1d6"));
t.ok("d2 dice + ability", isValidDice("1d6+STR"));
t.ok("d3 lowercase ability", isValidDice("1d6+str"));
t.ok("d4 dice + int", isValidDice("2d8+3"));
t.ok("d5 chained terms", isValidDice("1d20+5-1"));
t.ok("d6 max legal count", isValidDice(MAX_COUNT + "d6"));
t.ok("d7 whitespace tolerated", isValidDice(" 1d6 + 2 "));
t.ok("d8 uppercase D accepted", isValidDice("1D6"));

for (const die of LEGAL_DICE) {
  t.ok("d9 legal die d" + die, isValidDice("1d" + die));
}

// --- AST shape ------------------------------------------------------------
{
  const r = parseDice("2d8+STR-1");
  t.ok("a1 parses ok", r.ok);
  t.eq("a2 dice count", r.ast.dice.count, 2);
  t.eq("a3 die size", r.ast.dice.die, 8);
  t.eq("a4 term count", r.ast.terms.length, 2);
  t.eq("a5 ability term", [r.ast.terms[0].kind, r.ast.terms[0].value, r.ast.terms[0].sign], ["ability", "str", 1]);
  t.eq("a6 negative int term", [r.ast.terms[1].kind, r.ast.terms[1].value, r.ast.terms[1].sign], ["int", 1, -1]);
}

// --- rejects everything else ---------------------------------------------
const rejects = [
  ["", "empty"],
  ["   ", "whitespace only"],
  ["1d7", "illegal die"],
  ["1d5", "illegal die"],
  ["0d6", "count below min"],
  ["21d6", "count above max"],
  ["9999d6", "count wildly above max"],
  ["d6", "missing count"],
  ["1d", "missing die size"],
  ["5", "no dice term"],
  ["STR", "ability alone"],
  ["1d6+", "trailing operator"],
  ["1d6++2", "double operator"],
  ["1d6+1d6", "second dice term"],
  ["1d6+WISDOM", "unknown ability"],
  ["1d6+eval(1)", "call-like text"],
  ["1d6; DROP TABLE", "injection-ish"],
  ["1d6+9999", "term above bound"],
  ["1d6+1+1+1+1+1+1+1+1+1", "too many chained terms"],
  ["../../etc/passwd", "path-like"],
  ["1d6\n1d6", "newline"],
  [null, "null"],
  [undefined, "undefined"],
  [42, "number"],
  [{}, "object"]
];
rejects.forEach(([expr, why], i) => {
  const r = parseDice(expr);
  t.ok("x" + (i + 1) + " rejects " + why, !r.ok, r.ok ? "unexpectedly accepted " + JSON.stringify(expr) : null);
  if (!r.ok) t.ok("x" + (i + 1) + "r reason given", typeof r.reason === "string" && r.reason.length > 0);
});

// --- never throws ---------------------------------------------------------
{
  let threw = false;
  try {
    parseDice("d".repeat(500));
    parseDice("1d6+" + "9".repeat(500));
    parseDice(" \uFFFF");
  } catch (e) {
    threw = true;
  }
  t.ok("s1 parser never throws on hostile input", !threw);
}

// --- long input is rejected by length bound, not by scanning --------------
t.ok("s2 over-long expression rejected", !isValidDice("1d6" + "+1".repeat(100)));

t.done();
