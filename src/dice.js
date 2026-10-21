/* ============================================================================
   src/dice.js — the bounded dice grammar (§12.1)
   ============================================================================

   Spec §12.1, quoted verbatim:

       damage := dice { ("+" | "-") term }
       dice   := int "d" int        // 1 ≤ count ≤ 20 ; die ∈ {4,6,8,10,12,20,100}
       term   := int | ability      // int within finite bounds

   "A zero-dependency parser is a security boundary." This file therefore:
     - accepts ONLY the grammar above, nothing else,
     - never evaluates, never uses RegExp backtracking on unbounded input,
     - never calls eval/Function,
     - bounds every numeric literal,
     - returns a structured AST or a structured reason — it does not throw.

   rollDice() (S5) rolls a parsed expression against an INJECTED rng — the
   Judge's seeded stream (I5). It never reads ambient randomness when given one.
   ============================================================================ */

"use strict";

const LEGAL_DICE = [4, 6, 8, 10, 12, 20, 100];
const MIN_COUNT = 1;
const MAX_COUNT = 20;
const MAX_TERM = 999; // finite bound on flat modifiers
const MAX_EXPR_CHARS = 64; // a damage string is short by construction
const MAX_TERMS = 8; // bound on chained +/- terms

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

// Tokenize into: DICE | INT | ABILITY | PLUS | MINUS
// Hand-written scanner; no regex over the whole string.
function tokenize(src) {
  const tokens = [];
  let i = 0;
  const s = src;
  while (i < s.length) {
    const c = s[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === "+") {
      tokens.push({ t: "PLUS" });
      i++;
      continue;
    }
    if (c === "-") {
      tokens.push({ t: "MINUS" });
      i++;
      continue;
    }
    if (c >= "0" && c <= "9") {
      let num = "";
      while (i < s.length && s[i] >= "0" && s[i] <= "9") {
        num += s[i];
        i++;
        if (num.length > 4) return { ok: false, reason: "numeric literal too long" };
      }
      // "NdM" — the 'd' must directly follow the count
      if (i < s.length && (s[i] === "d" || s[i] === "D")) {
        i++;
        let die = "";
        while (i < s.length && s[i] >= "0" && s[i] <= "9") {
          die += s[i];
          i++;
          if (die.length > 3) return { ok: false, reason: "die size too long" };
        }
        if (!die.length) return { ok: false, reason: "missing die size after 'd'" };
        tokens.push({ t: "DICE", count: parseInt(num, 10), die: parseInt(die, 10) });
        continue;
      }
      tokens.push({ t: "INT", value: parseInt(num, 10) });
      continue;
    }
    // ability keyword
    if ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z")) {
      let word = "";
      while (i < s.length && /[A-Za-z]/.test(s[i])) {
        word += s[i];
        i++;
        if (word.length > 8) return { ok: false, reason: "identifier too long" };
      }
      const lower = word.toLowerCase();
      if (ABILITIES.indexOf(lower) === -1) {
        return { ok: false, reason: 'unknown ability "' + word + '"' };
      }
      tokens.push({ t: "ABILITY", value: lower });
      continue;
    }
    return { ok: false, reason: 'unexpected character "' + c + '"' };
  }
  return { ok: true, tokens };
}

// parse: dice { ("+"|"-") term }
function parseDice(expr) {
  if (typeof expr !== "string") {
    return { ok: false, reason: "dice expression must be a string" };
  }
  const src = expr.trim();
  if (!src.length) return { ok: false, reason: "empty dice expression" };
  if (src.length > MAX_EXPR_CHARS) {
    return { ok: false, reason: "expression exceeds " + MAX_EXPR_CHARS + " characters" };
  }

  const tk = tokenize(src);
  if (!tk.ok) return tk;
  const tokens = tk.tokens;
  if (!tokens.length) return { ok: false, reason: "no tokens" };

  // First token must be the dice term.
  const head = tokens[0];
  if (head.t !== "DICE") {
    return { ok: false, reason: "expression must begin with a dice term like 1d6" };
  }
  if (head.count < MIN_COUNT || head.count > MAX_COUNT) {
    return { ok: false, reason: "dice count " + head.count + " outside " + MIN_COUNT + ".." + MAX_COUNT };
  }
  if (LEGAL_DICE.indexOf(head.die) === -1) {
    return { ok: false, reason: "illegal die d" + head.die + "; legal: " + LEGAL_DICE.join(", ") };
  }

  const ast = { dice: { count: head.count, die: head.die }, terms: [], raw: src };

  let i = 1;
  while (i < tokens.length) {
    const op = tokens[i];
    if (op.t !== "PLUS" && op.t !== "MINUS") {
      return { ok: false, reason: "expected + or - between terms" };
    }
    const sign = op.t === "PLUS" ? 1 : -1;
    const term = tokens[i + 1];
    if (!term) return { ok: false, reason: "trailing operator with no term" };
    if (term.t === "INT") {
      if (term.value > MAX_TERM) {
        return { ok: false, reason: "term " + term.value + " exceeds bound " + MAX_TERM };
      }
      ast.terms.push({ kind: "int", value: term.value, sign });
    } else if (term.t === "ABILITY") {
      ast.terms.push({ kind: "ability", value: term.value, sign });
    } else if (term.t === "DICE") {
      // Grammar permits exactly one dice term, at the head.
      return { ok: false, reason: "only one dice term is permitted (at the start)" };
    } else {
      return { ok: false, reason: "invalid term" };
    }
    if (ast.terms.length > MAX_TERMS) {
      return { ok: false, reason: "more than " + MAX_TERMS + " chained terms" };
    }
    i += 2;
  }

  return { ok: true, ast };
}

function isValidDice(expr) {
  return parseDice(expr).ok;
}

// Deterministic roll (the Judge's only randomness comes through `rng`, a seeded
// stream — I5). Ability terms bind via `ctx.modifier(ability)`; absent a ctx
// they contribute 0. opts.crit doubles the dice count (5e-style, TUNING).
// Returns { total, rolls, count, faces, modTotal } or null if `expr` is invalid.
function rollDice(expr, ctx, rng, opts) {
  const parsed = parseDice(expr);
  if (!parsed.ok) return null;
  opts = opts || {};
  const r = rng || Math.random;
  const faces = parsed.ast.dice.die;
  const count = opts.crit ? parsed.ast.dice.count * 2 : parsed.ast.dice.count;
  const rolls = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const roll = 1 + Math.floor(r() * faces);
    rolls.push(roll);
    total += roll;
  }
  let modTotal = 0;
  for (const term of parsed.ast.terms) {
    const v = term.kind === "int" ? term.value : (ctx && typeof ctx.modifier === "function" ? ctx.modifier(term.value) : 0);
    modTotal += term.sign * v;
  }
  total += modTotal;
  return { total: Math.max(0, total), rolls, count, faces, modTotal };
}

module.exports = { parseDice, isValidDice, rollDice, LEGAL_DICE, ABILITIES, MIN_COUNT, MAX_COUNT, MAX_TERM };
