/* ============================================================================
   tools/latency_probe.js — REAL streamed turns: TTFT, wall-clock, tokens/sec
   ============================================================================

   THIS TOOL COSTS MONEY. It fires real generation calls. It is guarded behind an
   explicit --live flag and prints a rough cost estimate first. Without --live it
   prints the plan and the estimate and exits without spending a cent.

   For each provider whose key is present, it runs the scripted conversation under:
       1-call · 2-call · 2-call (classify routed to --classify-model, if given)
   recording, per turn: TTFT (time to first token of the visible reply, requires
   streaming), total turn wall-clock, and tokens/sec. It aggregates mean / median
   / p95 and prints whether each config clears the real-time bars.

   BENCHMARK TARGETS (printed alongside results for context):
     - Real-time text : TTFT  < 500 ms
     - Real-time voice: TTFT  < 250 ms
     - Turn budget    : total < 2 s   (incumbents like Convai are criticized for
                        ~2 s turn times in action-RPGs)

   Two-call latency reality: the visible reply cannot begin until the classify
   call returns, so a 2-call turn's TTFT = classify(total) + voice(TTFT). Routing
   the lean classify call to a cheaper/faster model is the main mitigation — hence
   the --classify-model row.

   HONEST NUMBERS ONLY: nothing here is fabricated. With no keys, no provider runs
   and results/latency_probe.md is left as the committed template.
   ============================================================================ */

"use strict";

const path = require("path");
const fs = require("fs");
const { captureConversation } = require(path.join(__dirname, "lib", "prompt_capture.js"));
const configs = require(path.join(__dirname, "lib", "configs.js"));
const script = require(path.join(__dirname, "lib", "script.js"));

// Real-time benchmark bars.
const TARGET_TTFT_TEXT_MS = 500;
const TARGET_TTFT_VOICE_MS = 250;
const TARGET_TURN_MS = 2000;

// TUNING: approximate public list prices ($ per 1M tokens) purely for the
// pre-run cost GUARD. Verify against current pricing before trusting a number —
// these drift and are not authoritative.
const PRICE_PER_MTOK = {
  claude: { model: "claude-opus-4-8", in: 15.0, out: 75.0 },
  gpt: { model: "gpt-4o", in: 2.5, out: 10.0 },
  gemini: { model: "gemini-2.5-flash", in: 0.3, out: 2.5 }
};
const CHEAP_CLASSIFY_MAX_TOKENS = 24; // tone JSON is tiny
const VOICE_MAX_TOKENS = 300;

/* -------------------------------------------------------------------------- */
/* arg parsing                                                                 */
/* -------------------------------------------------------------------------- */
function parseArgs(argv) {
  const args = { live: false, classifyModel: null, turns: null };
  for (const a of argv) {
    if (a === "--live") args.live = true;
    else if (a.startsWith("--classify-model=")) args.classifyModel = a.split("=")[1];
    else if (a.startsWith("--turns=")) args.turns = parseInt(a.split("=")[1], 10) || null;
  }
  return args;
}

/* -------------------------------------------------------------------------- */
/* Which providers can run                                                     */
/* -------------------------------------------------------------------------- */
function providerAvailability() {
  return [
    { family: "claude", model: PRICE_PER_MTOK.claude.model, keyEnv: "ANTHROPIC_API_KEY", key: process.env.ANTHROPIC_API_KEY },
    { family: "gpt", model: PRICE_PER_MTOK.gpt.model, keyEnv: "OPENAI_API_KEY", key: process.env.OPENAI_API_KEY },
    { family: "gemini", model: PRICE_PER_MTOK.gemini.model, keyEnv: "GEMINI_API_KEY", key: process.env.GEMINI_API_KEY }
  ].map((p) => ({ ...p, available: !!p.key }));
}

/* -------------------------------------------------------------------------- */
/* Build per-turn config call-plans (reuses the token tool's config modeling)  */
/* -------------------------------------------------------------------------- */
// Returns { turns: [ { config: [ {role, system, user, maxTokens}, ... ] } ] }
async function buildPlans(classifyModel, turnLimit) {
  const scriptLines = turnLimit ? script.SCRIPT.slice(0, turnLimit) : script.SCRIPT;
  const cap = await captureConversation({
    buildMind: script.buildMind,
    script: scriptLines,
    cannedReply: script.CANNED_REPLY
  });

  const rows = classifyModel
    ? ["1-call", "2-call", "2-call+cheapClassify"]
    : ["1-call", "2-call"];

  const perTurn = [];
  for (const turn of cap.turns) {
    const built = configs.buildConfigPrompts({
      combinedPrompt: turn.combinedPrompt,
      snapshot: turn.snapshot,
      name: cap.mindName
    });
    const user = "(the player's line is embedded in the system prompt above)";
    const plan = {};
    plan["1-call"] = [{ role: "combined", system: built["1-call"][0], user, maxTokens: VOICE_MAX_TOKENS }];
    plan["2-call"] = [
      { role: "classify", system: built["2-call"][0], user, maxTokens: CHEAP_CLASSIFY_MAX_TOKENS },
      { role: "voice", system: built["2-call"][1], user, maxTokens: VOICE_MAX_TOKENS }
    ];
    if (classifyModel) {
      plan["2-call+cheapClassify"] = [
        { role: "classify", system: built["2-call"][0], user, maxTokens: CHEAP_CLASSIFY_MAX_TOKENS, modelOverride: classifyModel },
        { role: "voice", system: built["2-call"][1], user, maxTokens: VOICE_MAX_TOKENS }
      ];
    }
    perTurn.push(plan);
  }
  return { rows, perTurn, mindName: cap.mindName };
}

/* -------------------------------------------------------------------------- */
/* Streaming callers — one per family. Return {ttftMs, totalMs, outputTokens}. */
/* -------------------------------------------------------------------------- */

async function* sseLines(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield line;
    }
  }
  if (buf.trim()) yield buf.trim();
}

async function streamClaude(model, system, user, maxTokens, apiKey) {
  const start = performance.now();
  let ttft = null;
  let outTokens = null;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      stream: true,
      system,
      messages: [{ role: "user", content: user }]
    })
  });
  if (!res.ok) throw new Error("claude HTTP " + res.status + ": " + (await res.text()).slice(0, 200));
  for await (const line of sseLines(res)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") break;
    let ev;
    try { ev = JSON.parse(payload); } catch { continue; }
    if (ev.type === "content_block_delta" && ev.delta && typeof ev.delta.text === "string") {
      if (ttft == null) ttft = performance.now() - start;
    }
    if (ev.type === "message_delta" && ev.usage && ev.usage.output_tokens != null) {
      outTokens = ev.usage.output_tokens;
    }
  }
  const totalMs = performance.now() - start;
  return { ttftMs: ttft == null ? totalMs : ttft, totalMs, outputTokens: outTokens };
}

async function streamOpenAI(model, system, user, maxTokens, apiKey) {
  const start = performance.now();
  let ttft = null;
  let outTokens = null;
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + apiKey },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ]
    })
  });
  if (!res.ok) throw new Error("openai HTTP " + res.status + ": " + (await res.text()).slice(0, 200));
  for await (const line of sseLines(res)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") break;
    let ev;
    try { ev = JSON.parse(payload); } catch { continue; }
    const delta = ev.choices && ev.choices[0] && ev.choices[0].delta;
    if (delta && typeof delta.content === "string" && delta.content.length) {
      if (ttft == null) ttft = performance.now() - start;
    }
    if (ev.usage && ev.usage.completion_tokens != null) outTokens = ev.usage.completion_tokens;
  }
  const totalMs = performance.now() - start;
  return { ttftMs: ttft == null ? totalMs : ttft, totalMs, outputTokens: outTokens };
}

async function streamGemini(model, system, user, maxTokens, apiKey) {
  const start = performance.now();
  let ttft = null;
  let outTokens = null;
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) +
    ":streamGenerateContent?alt=sse&key=" +
    encodeURIComponent(apiKey);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: maxTokens }
    })
  });
  if (!res.ok) throw new Error("gemini HTTP " + res.status + ": " + (await res.text()).slice(0, 200));
  for await (const line of sseLines(res)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    let ev;
    try { ev = JSON.parse(payload); } catch { continue; }
    const parts = ev.candidates && ev.candidates[0] && ev.candidates[0].content && ev.candidates[0].content.parts;
    if (parts && parts.some((p) => typeof p.text === "string" && p.text.length)) {
      if (ttft == null) ttft = performance.now() - start;
    }
    if (ev.usageMetadata && ev.usageMetadata.candidatesTokenCount != null) {
      outTokens = ev.usageMetadata.candidatesTokenCount;
    }
  }
  const totalMs = performance.now() - start;
  return { ttftMs: ttft == null ? totalMs : ttft, totalMs, outputTokens: outTokens };
}

function streamerFor(family) {
  if (family === "claude") return streamClaude;
  if (family === "gpt") return streamOpenAI;
  if (family === "gemini") return streamGemini;
  throw new Error("no streamer for " + family);
}

/* -------------------------------------------------------------------------- */
/* Aggregation                                                                 */
/* -------------------------------------------------------------------------- */
function pctile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}
function stats(arr) {
  const a = arr.filter((x) => typeof x === "number").slice().sort((x, y) => x - y);
  if (!a.length) return { mean: null, median: null, p95: null, n: 0 };
  const mean = a.reduce((s, x) => s + x, 0) / a.length;
  const median = pctile(a, 50);
  const p95 = pctile(a, 95);
  return { mean, median, p95, n: a.length };
}

/* -------------------------------------------------------------------------- */
/* Live run                                                                    */
/* -------------------------------------------------------------------------- */
async function runLive(provider, plans, defaultModel) {
  const streamer = streamerFor(provider.family);
  const perRow = {};
  for (const row of plans.rows) {
    perRow[row] = { ttft: [], total: [], tps: [], errors: 0 };
  }

  for (const turnPlan of plans.perTurn) {
    for (const row of plans.rows) {
      const calls = turnPlan[row];
      try {
        let precedingTotal = 0;
        let visible = null;
        for (let i = 0; i < calls.length; i++) {
          const call = calls[i];
          const model = call.modelOverride || defaultModel;
          const r = await streamer(model, call.system, call.user, call.maxTokens, provider.key);
          if (i < calls.length - 1) precedingTotal += r.totalMs;
          else visible = r;
        }
        const turnTotal = precedingTotal + visible.totalMs;
        const visibleTTFT = precedingTotal + visible.ttftMs;
        perRow[row].ttft.push(visibleTTFT);
        perRow[row].total.push(turnTotal);
        if (visible.outputTokens && visible.totalMs > 0) {
          perRow[row].tps.push(visible.outputTokens / (visible.totalMs / 1000));
        }
      } catch (e) {
        perRow[row].errors++;
        console.error("  [" + provider.family + "/" + row + "] turn error: " + (e.message || e));
      }
    }
  }

  const rows = {};
  for (const row of plans.rows) {
    rows[row] = {
      ttft: stats(perRow[row].ttft),
      total: stats(perRow[row].total),
      tps: stats(perRow[row].tps),
      errors: perRow[row].errors
    };
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Cost guard (rough, pre-run)                                                 */
/* -------------------------------------------------------------------------- */
function roughCostEstimate(plans, providers) {
  // chars/4 is a documented ROUGH heuristic for the guard ONLY — NOT a tokenizer.
  const APPROX_OUT_TOKENS = 120;
  let inputCharsPerProvider = 0;
  let callsPerProvider = 0;
  for (const turnPlan of plans.perTurn) {
    for (const row of plans.rows) {
      for (const call of turnPlan[row]) {
        inputCharsPerProvider += call.system.length + call.user.length;
        callsPerProvider++;
      }
    }
  }
  const approxInTokens = Math.round(inputCharsPerProvider / 4);
  const est = [];
  for (const p of providers) {
    if (!p.available) continue;
    const price = PRICE_PER_MTOK[p.family];
    const outTokens = APPROX_OUT_TOKENS * callsPerProvider;
    const dollars =
      (approxInTokens / 1e6) * price.in + (outTokens / 1e6) * price.out;
    est.push({ family: p.family, model: price.model, approxInTokens, calls: callsPerProvider, dollars });
  }
  return est;
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                   */
/* -------------------------------------------------------------------------- */
function ms(x) { return x == null ? "—" : Math.round(x) + "ms"; }
function clears(v, bar) { return v == null ? "—" : v < bar ? "YES" : "no"; }

function renderTargets() {
  return [
    "REAL-TIME BENCHMARK TARGETS:",
    "  TTFT (text)  < " + TARGET_TTFT_TEXT_MS + "ms",
    "  TTFT (voice) < " + TARGET_TTFT_VOICE_MS + "ms",
    "  turn total   < " + TARGET_TURN_MS + "ms   (incumbents ~2s in action-RPGs)"
  ].join("\n");
}

function renderLive(family, model, rows) {
  const lines = [];
  lines.push("PROVIDER: " + family + " [" + model + "]");
  lines.push(
    "  " +
      pad("config", 24) +
      pad("TTFT mean/med/p95", 26) +
      pad("total mean/med/p95", 26) +
      pad("tok/s med", 11) +
      pad("<500ms", 8) +
      pad("<2s", 6) +
      "errs"
  );
  for (const row of Object.keys(rows)) {
    const r = rows[row];
    lines.push(
      "  " +
        pad(row, 24) +
        pad(ms(r.ttft.mean) + "/" + ms(r.ttft.median) + "/" + ms(r.ttft.p95), 26) +
        pad(ms(r.total.mean) + "/" + ms(r.total.median) + "/" + ms(r.total.p95), 26) +
        pad(r.tps.median == null ? "—" : r.tps.median.toFixed(1), 11) +
        pad(clears(r.ttft.median, TARGET_TTFT_TEXT_MS), 8) +
        pad(clears(r.total.median, TARGET_TURN_MS), 6) +
        String(r.errors)
    );
  }
  return lines.join("\n");
}
function pad(s, n) { s = String(s); return s.length >= n ? s + " " : s + " ".repeat(n - s.length); }

function renderMarkdown(allResults, isoTime, classifyModel) {
  const md = [];
  md.push("# Latency Probe — results");
  md.push("");
  md.push("_Generated: " + isoTime + "_  ");
  md.push("_Streamed real turns. TTFT = time to first token of the VISIBLE reply._");
  md.push("");
  md.push("**Targets:** TTFT text `<" + TARGET_TTFT_TEXT_MS + "ms` · TTFT voice `<" + TARGET_TTFT_VOICE_MS +
    "ms` · turn total `<" + TARGET_TURN_MS + "ms` (incumbents ~2s in action-RPGs).");
  if (classifyModel) md.push("`--classify-model=" + classifyModel + "` routes the lean classify call to a cheaper model.");
  md.push("");
  for (const pr of allResults) {
    md.push("## " + pr.family + " (`" + pr.model + "`)");
    md.push("");
    md.push("| config | TTFT mean | TTFT median | TTFT p95 | total mean | total median | total p95 | tok/s median | clears <500ms | clears <2s | errors |");
    md.push("|---|---|---|---|---|---|---|---|---|---|---|");
    for (const row of Object.keys(pr.rows)) {
      const r = pr.rows[row];
      md.push(
        "| `" + row + "` | " + ms(r.ttft.mean) + " | " + ms(r.ttft.median) + " | " + ms(r.ttft.p95) +
        " | " + ms(r.total.mean) + " | " + ms(r.total.median) + " | " + ms(r.total.p95) +
        " | " + (r.tps.median == null ? "—" : r.tps.median.toFixed(1)) +
        " | " + clears(r.ttft.median, TARGET_TTFT_TEXT_MS) +
        " | " + clears(r.total.median, TARGET_TURN_MS) + " | " + r.errors + " |"
      );
    }
    md.push("");
  }
  md.push("## How to read this");
  md.push("");
  md.push("- Latency, not tokens, decides real-time RPG viability. A 2-call config that clears");
  md.push("  `<500ms` TTFT is viable even if it costs more tokens than 1-call.");
  md.push("- The 2-call TTFT includes the full classify round trip before the reply can begin;");
  md.push("  `--classify-model` (a cheaper/faster classifier) is the mitigation to watch.");
  md.push("");
  return md.join("\n");
}

/* -------------------------------------------------------------------------- */
/* main                                                                        */
/* -------------------------------------------------------------------------- */
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const providers = providerAvailability();
  const plans = await buildPlans(args.classifyModel, args.turns);

  console.log("\n=== PERSONA LATENCY PROBE ===\n");
  console.log(renderTargets());
  console.log("");
  console.log("Config rows: " + plans.rows.join(", "));
  console.log("Scripted turns: " + plans.perTurn.length);
  console.log("");

  const reachable = providers.filter((p) => p.available);
  console.log("Providers:");
  for (const p of providers) {
    console.log("  " + p.family + " [" + p.model + "]: " + (p.available ? "key present" : "SKIP — " + p.keyEnv + " not set"));
  }
  console.log("");

  // Cost guard.
  const est = roughCostEstimate(plans, providers);
  if (est.length) {
    console.log("ROUGH cost estimate (chars/4 heuristic + ~120 out-tokens/call — NOT authoritative):");
    let sum = 0;
    for (const e of est) {
      console.log("  " + e.family + " [" + e.model + "]: ~" + e.calls + " calls, ~$" + e.dollars.toFixed(4));
      sum += e.dollars;
    }
    console.log("  TOTAL across providers: ~$" + sum.toFixed(4));
    console.log("");
  }

  if (!args.live) {
    console.log("DRY RUN — no calls made, no money spent.");
    console.log("Re-run with --live to fire real streamed turns:");
    console.log("    node tools/latency_probe.js --live [--classify-model=<cheap-model-id>] [--turns=N]");
    console.log("\nresults/latency_probe.md left as the committed template.");
    return;
  }

  if (!reachable.length) {
    console.log("--live requested but NO provider key is present. Nothing to run.");
    console.log("results/latency_probe.md left as the committed template.");
    return;
  }

  console.log(">>> LIVE: firing real streamed turns. This costs money. <<<\n");
  const allResults = [];
  for (const p of reachable) {
    console.log("Running " + p.family + " ...");
    const rows = await runLive(p, plans, p.model);
    allResults.push({ family: p.family, model: p.model, rows });
    console.log(renderLive(p.family, p.model, rows));
    console.log("");
  }

  const isoTime = new Date().toISOString();
  const resultsDir = path.join(__dirname, "results");
  if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });
  const outFile = path.join(resultsDir, "latency_probe.md");
  fs.writeFileSync(outFile, renderMarkdown(allResults, isoTime, args.classifyModel), "utf8");
  console.log("Wrote real numbers to " + path.relative(process.cwd(), outFile));
}

if (require.main === module) {
  main().catch((e) => {
    console.error("latency_probe failed:", e && e.stack ? e.stack : e);
    process.exit(1);
  });
}

module.exports = { parseArgs, buildPlans, stats, pctile, roughCostEstimate, providerAvailability };
