/* ============================================================================
   tools/token_audit.js — token cost of the four prompt configs, per provider
   ============================================================================

   Runs the fixed scripted conversation (tools/lib/script.js) through the REAL
   engine under a MOCK transport (no paid generation), captures every system
   prompt, and counts input tokens for each of the four configs with each
   available, model-specific counter:

       1-call · 1-call+statSummary · 2-call · 2-call+statSummary

   Output tokens are ~config-independent (the reply generates once); we count the
   canned reply stand-in ONCE per provider and say so. See tools/lib/configs.js
   for the honesty note on how the configs are modeled.

   `runAudit(...)` is pure and injectable (tests drive it with a stub counter).
   The CLI wires real adapters, prints a table, and writes tools/results/
   token_audit.md — but ONLY when at least one real provider is reachable; with
   no keys it leaves the committed template untouched.
   ============================================================================ */

"use strict";

const path = require("path");
const fs = require("fs");
const { captureConversation } = require(path.join(__dirname, "lib", "prompt_capture.js"));
const configs = require(path.join(__dirname, "lib", "configs.js"));

// Core, pure-ish audit. Deterministic given a deterministic buildMind + counters.
async function runAudit(opts) {
  const buildMind = opts.buildMind;
  const script = opts.script;
  const cannedReply = opts.cannedReply;
  const counters = opts.counters || [];

  const available = counters.filter((c) => c && c.available);
  const skipped = counters
    .filter((c) => c && !c.available)
    .map((c) => ({ family: c.family, model: c.model, reason: c.reason || "unavailable" }));

  // 1) Drive the engine once; capture per-turn combined prompt + snapshot.
  const cap = await captureConversation({ buildMind, script, cannedReply });

  // 2) Build the four config prompt-sets for every turn.
  //    perConfigPrompts[config] = [ [turn0 prompts...], [turn1 prompts...], ... ]
  const perConfigPrompts = {};
  for (const name of configs.CONFIG_ORDER) perConfigPrompts[name] = [];
  let totalCallsByConfig = {};
  for (const name of configs.CONFIG_ORDER) totalCallsByConfig[name] = 0;

  for (const turn of cap.turns) {
    const built = configs.buildConfigPrompts({
      combinedPrompt: turn.combinedPrompt,
      snapshot: turn.snapshot,
      name: cap.mindName
    });
    for (const name of configs.CONFIG_ORDER) {
      perConfigPrompts[name].push(built[name]);
      totalCallsByConfig[name] += built[name].length;
    }
  }

  // 3) Structural (not-a-token) char totals — always available, clearly labeled.
  const charsByConfig = {};
  for (const name of configs.CONFIG_ORDER) {
    let chars = 0;
    for (const turnPrompts of perConfigPrompts[name]) {
      for (const p of turnPrompts) chars += p.length;
    }
    charsByConfig[name] = chars;
  }

  // 4) Token counts per available counter per config (sum over all round trips).
  const perConfig = {};
  for (const name of configs.CONFIG_ORDER) {
    perConfig[name] = {
      calls: totalCallsByConfig[name],
      chars: charsByConfig[name],
      counters: {}
    };
  }

  for (const counter of available) {
    for (const name of configs.CONFIG_ORDER) {
      let total = 0;
      for (const turnPrompts of perConfigPrompts[name]) {
        for (const p of turnPrompts) {
          total += await counter.count(p);
        }
      }
      perConfig[name].counters[counter.family] = { model: counter.model, inputTokens: total };
    }
  }

  // 5) Ratios vs the 1-call baseline, per counter.
  for (const counter of available) {
    const base = perConfig[configs.BASELINE_CONFIG].counters[counter.family].inputTokens;
    for (const name of configs.CONFIG_ORDER) {
      const rec = perConfig[name].counters[counter.family];
      rec.ratio = base > 0 ? rec.inputTokens / base : null;
    }
  }
  // Char ratios too (structural).
  {
    const base = charsByConfig[configs.BASELINE_CONFIG];
    for (const name of configs.CONFIG_ORDER) {
      perConfig[name].charRatio = base > 0 ? charsByConfig[name] / base : null;
    }
  }

  // 6) Output tokens: count the canned reply once per counter (config-independent).
  const output = { counters: {}, note: null, cannedReply };
  for (const counter of available) {
    output.counters[counter.family] = {
      model: counter.model,
      outputTokens: await counter.count(cannedReply)
    };
  }
  output.note =
    "Output is the canned mock reply counted ONCE (the reply generates once, so it is " +
    "~config-independent). The 2-call configs emit an additional tiny tone-only JSON in call 1 " +
    "(~2-4 tokens), not included here. Real generated-output tokens come from latency_probe --live.";

  return {
    timestamp: null, // caller stamps (engine never reads the clock; the tool may)
    turns: cap.turns.length,
    configOrder: configs.CONFIG_ORDER,
    baseline: configs.BASELINE_CONFIG,
    perConfig,
    output,
    skipped,
    availableFamilies: available.map((c) => c.family),
    script
  };
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                   */
/* -------------------------------------------------------------------------- */

function fmtRatio(r) {
  return r == null ? "—" : r.toFixed(3) + "×";
}

function renderTable(result) {
  const lines = [];
  const fams = result.availableFamilies;

  lines.push("Turns in script: " + result.turns);
  lines.push("Baseline config: " + result.baseline);
  lines.push("");

  // Structural (char) table — always present.
  lines.push("STRUCTURAL (character counts — NOT tokens; a shape sanity check):");
  lines.push(
    pad("config", 24) + pad("round-trips", 13) + pad("chars", 12) + pad("chars-ratio", 12)
  );
  for (const name of result.configOrder) {
    const c = result.perConfig[name];
    lines.push(
      pad(name, 24) + pad(String(c.calls), 13) + pad(String(c.chars), 12) + pad(fmtRatio(c.charRatio), 12)
    );
  }
  lines.push("");

  if (!fams.length) {
    lines.push("TOKEN COUNTS: (none — no provider counter was reachable in this environment)");
    for (const s of result.skipped) {
      lines.push("  skipped " + s.family + " [" + s.model + "]: " + s.reason);
    }
    return lines.join("\n");
  }

  for (const fam of fams) {
    const model = result.perConfig[result.baseline].counters[fam].model;
    lines.push("TOKENS — " + fam + " [" + model + "] (exact, model-specific):");
    lines.push(
      pad("config", 24) + pad("input", 12) + pad("ratio", 10) + pad("output(once)", 14)
    );
    const out = result.output.counters[fam] ? result.output.counters[fam].outputTokens : "—";
    for (const name of result.configOrder) {
      const rec = result.perConfig[name].counters[fam];
      lines.push(
        pad(name, 24) +
          pad(String(rec.inputTokens), 12) +
          pad(fmtRatio(rec.ratio), 10) +
          pad(String(out), 14)
      );
    }
    lines.push("");
  }

  if (result.skipped.length) {
    lines.push("Skipped providers:");
    for (const s of result.skipped) {
      lines.push("  " + s.family + " [" + s.model + "]: " + s.reason);
    }
    lines.push("");
  }
  lines.push("Output note: " + result.output.note);
  return lines.join("\n");
}

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s + " " : s + " ".repeat(n - s.length);
}

function renderMarkdown(result, isoTime) {
  const fams = result.availableFamilies;
  const md = [];
  md.push("# Token Audit — results");
  md.push("");
  md.push("_Generated: " + isoTime + "_  ");
  md.push("_Script turns: " + result.turns + " · baseline: `" + result.baseline + "`_");
  md.push("");
  md.push("> Configs are modeled at the tool layer (the engine does one combined call today —");
  md.push("> see `tools/lib/configs.js`). The `1-call` prompt is the engine's real captured");
  md.push("> output; the other three are documented transforms of it.");
  md.push("");

  md.push("## Models counted");
  md.push("");
  md.push("| family | model | tokenizer |");
  md.push("|---|---|---|");
  const tk = { claude: "count_tokens API (exact)", gpt: "gpt-tokenizer (offline, exact)", gemini: "GenAI countTokens (exact)" };
  for (const fam of fams) {
    md.push("| " + fam + " | `" + result.perConfig[result.baseline].counters[fam].model + "` | " + (tk[fam] || "—") + " |");
  }
  if (!fams.length) md.push("| — | — | (no provider reachable) |");
  md.push("");

  md.push("## Structural (character counts — NOT tokens)");
  md.push("");
  md.push("| config | round-trips | chars | chars ratio |");
  md.push("|---|---|---|---|");
  for (const name of result.configOrder) {
    const c = result.perConfig[name];
    md.push("| `" + name + "` | " + c.calls + " | " + c.chars + " | " + fmtRatio(c.charRatio) + " |");
  }
  md.push("");

  for (const fam of fams) {
    const model = result.perConfig[result.baseline].counters[fam].model;
    const out = result.output.counters[fam].outputTokens;
    md.push("## Tokens — " + fam + " (`" + model + "`)");
    md.push("");
    md.push("| config | input tokens | ratio vs 1-call | output tokens (once) |");
    md.push("|---|---|---|---|");
    for (const name of result.configOrder) {
      const rec = result.perConfig[name].counters[fam];
      md.push("| `" + name + "` | " + rec.inputTokens + " | " + fmtRatio(rec.ratio) + " | " + out + " |");
    }
    md.push("");
  }

  if (result.skipped.length) {
    md.push("## Skipped providers");
    md.push("");
    for (const s of result.skipped) md.push("- **" + s.family + "** (`" + s.model + "`): " + s.reason);
    md.push("");
  }
  md.push("## Notes");
  md.push("");
  md.push("- " + result.output.note);
  md.push("- Ratio matters more than absolute counts for the config decision.");
  md.push("");
  return md.join("\n");
}

/* -------------------------------------------------------------------------- */
/* CLI                                                                         */
/* -------------------------------------------------------------------------- */

async function main() {
  const script = require(path.join(__dirname, "lib", "script.js"));
  const { buildDefaultCounters } = require(path.join(__dirname, "lib", "counters.js"));

  const counters = buildDefaultCounters();
  const result = await runAudit({
    buildMind: script.buildMind,
    script: script.SCRIPT,
    cannedReply: script.CANNED_REPLY,
    counters
  });
  const isoTime = new Date().toISOString();
  result.timestamp = isoTime;

  console.log("\n=== PERSONA TOKEN AUDIT ===\n");
  console.log(renderTable(result));
  console.log("");

  const resultsDir = path.join(__dirname, "results");
  const outFile = path.join(resultsDir, "token_audit.md");
  if (result.availableFamilies.length > 0) {
    if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });
    fs.writeFileSync(outFile, renderMarkdown(result, isoTime), "utf8");
    console.log("Wrote real numbers to " + path.relative(process.cwd(), outFile));
  } else {
    console.log(
      "No provider counter was reachable — leaving tools/results/token_audit.md as the committed template.\n" +
        "Set ANTHROPIC_API_KEY and/or install gpt-tokenizer / @google/genai to produce real numbers."
    );
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error("token_audit failed:", e && e.stack ? e.stack : e);
    process.exit(1);
  });
}

module.exports = { runAudit, renderTable, renderMarkdown };
