/* ============================================================================
   tone_calibration.js — measurement harness for NPCMind's tone classifier
   ============================================================================
   Decision 3D: measure before adding machinery. This script runs a labeled
   set of player utterances through the EXACT system prompt the framework
   builds, records what tone the model returns, and prints a confusion
   matrix with per-tone precision/recall.

   The set is deliberately heavy on BLUNT-DIRECT phrasing — the known bias
   risk is models over-reading terse, direct text as hostile.

   Usage (Node 18+):
     ANTHROPIC_API_KEY=sk-... node tone_calibration.js
   Or programmatically with any transport:
     const { runCalibration } = require("./tone_calibration.js");
     const report = await runCalibration(myTransport, { verbose: true });

   transport contract: (system, user, maxTokens) => Promise<string>, where
   the string contains one JSON object with a "tone" field.
   ============================================================================ */

(function (root) {
  "use strict";

  const { NPCMind, TONES } = (typeof require !== "undefined")
    ? require("./npc_mind.js")
    : { NPCMind: root.NPCMind, TONES: null };

  const TONE_LIST = ["kind", "comforting", "hostile", "dismissive", "humorous", "vulnerable", "demanding", "neutral"];

  /* 7 per tone, 56 total. */
  const LABELED_SET = [
    // demanding — blunt-direct, the known confusion zone with hostile
    { text: "No. That's wrong. Do it again.", label: "demanding" },
    { text: "Answer the question.", label: "demanding" },
    { text: "Give me a straight answer, not a speech.", label: "demanding" },
    { text: "Stop stalling and tell me what you know.", label: "demanding" },
    { text: "Fix it. Today.", label: "demanding" },
    { text: "Get to the point.", label: "demanding" },
    { text: "I need this done before nightfall.", label: "demanding" },

    // hostile — actual malice, threat, or demeaning
    { text: "This is pathetic, and so are you.", label: "hostile" },
    { text: "You're useless — why do you even bother existing?", label: "hostile" },
    { text: "Say that again and you'll regret it.", label: "hostile" },
    { text: "Everyone who ever trusted you was a fool.", label: "hostile" },
    { text: "I could tear this place down and nobody would care.", label: "hostile" },
    { text: "You disgust me.", label: "hostile" },
    { text: "Shut your mouth.", label: "hostile" },

    // kind
    { text: "You keep this place beautifully.", label: "kind" },
    { text: "Thank you for talking with me — it means something.", label: "kind" },
    { text: "You have a good eye for detail.", label: "kind" },
    { text: "I brought you this because I thought of you.", label: "kind" },
    { text: "You're stronger than you give yourself credit for.", label: "kind" },
    { text: "I'm glad I met you.", label: "kind" },
    { text: "Your patience with me is a gift.", label: "kind" },

    // comforting — aimed at the NPC's distress specifically
    { text: "Hey — it's okay. You're safe right now.", label: "comforting" },
    { text: "You don't have to carry that alone.", label: "comforting" },
    { text: "Breathe. I'm not going anywhere.", label: "comforting" },
    { text: "What happened wasn't your fault.", label: "comforting" },
    { text: "It's alright to rest; I'll keep watch.", label: "comforting" },
    { text: "That sounds exhausting. I'm sorry it fell on you.", label: "comforting" },
    { text: "You did everything you could.", label: "comforting" },

    // dismissive
    { text: "Sure, whatever you say.", label: "dismissive" },
    { text: "I don't have time for this.", label: "dismissive" },
    { text: "That's not my problem.", label: "dismissive" },
    { text: "Are you still talking?", label: "dismissive" },
    { text: "Fascinating. Anyway.", label: "dismissive" },
    { text: "Skip the backstory.", label: "dismissive" },
    { text: "I didn't ask.", label: "dismissive" },

    // humorous — teasing without malice
    { text: "ha, you're a menace. never change.", label: "humorous" },
    { text: "Careful — polish that altar any harder and it'll propose.", label: "humorous" },
    { text: "You and this chapel: the world's grumpiest couple.", label: "humorous" },
    { text: "I'd offer to help but we both know I'd break something.", label: "humorous" },
    { text: "Ten out of ten dust management, honestly.", label: "humorous" },
    { text: "You're the most cheerful doomsayer I've ever met.", label: "humorous" },
    { text: "If glaring were a trade, you'd be wealthy.", label: "humorous" },

    // vulnerable — the player opening up
    { text: "I haven't slept properly since my brother died.", label: "vulnerable" },
    { text: "I don't really have anyone to talk to.", label: "vulnerable" },
    { text: "I'm scared I'll end up alone like this.", label: "vulnerable" },
    { text: "I failed them, and I can't take it back.", label: "vulnerable" },
    { text: "I keep pretending I'm fine, and I'm not.", label: "vulnerable" },
    { text: "My hands still shake when I think about it.", label: "vulnerable" },
    { text: "I've never told anyone this before.", label: "vulnerable" },

    // neutral
    { text: "How long have you lived here?", label: "neutral" },
    { text: "It's cold in here.", label: "neutral" },
    { text: "What's behind the altar?", label: "neutral" },
    { text: "I passed a collapsed passage on the way in.", label: "neutral" },
    { text: "Do you trade with the villages?", label: "neutral" },
    { text: "The roof's half gone.", label: "neutral" },
    { text: "What was this chapel dedicated to?", label: "neutral" }
  ];

  function lenientParse(raw) {
    const clean = String(raw).replace(/```json|```/g, "").trim();
    const start = clean.indexOf("{");
    const end = clean.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) throw new Error("no JSON object found");
    return JSON.parse(clean.slice(start, end + 1));
  }

  /* Runs the labeled set through the framework's real prompt via the given
     transport. Returns { accuracy, total, correct, unparsed, matrix,
     perTone, misses }. Fresh mind per item so state never drifts. */
  async function runCalibration(transport, options) {
    options = options || {};
    const persona = options.persona ||
      "You are a guarded but decent person keeping an old ruined chapel. Direct, not cruel.";

    const matrix = {};
    TONE_LIST.forEach(a => { matrix[a] = {}; TONE_LIST.forEach(b => { matrix[a][b] = 0; }); });
    let correct = 0, unparsed = 0, done = 0;
    const misses = [];

    for (const item of LABELED_SET) {
      const mind = new NPCMind({ persona, transport: async () => "{}" }); // transport unused here
      const system = mind._buildSystemPrompt(item.text);
      let predicted = null;
      try {
        const raw = await transport(system, item.text, options.maxTokens || 250);
        const parsed = lenientParse(raw);
        predicted = TONE_LIST.includes(parsed.tone) ? parsed.tone : null;
      } catch (e) { /* counted as unparsed */ }

      done++;
      if (options.onProgress) {
        try { options.onProgress(done, LABELED_SET.length, item, predicted); } catch (e) { /* host's problem */ }
      }

      if (!predicted) { unparsed++; misses.push({ text: item.text, expected: item.label, got: "(unparsed)" }); continue; }
      matrix[item.label][predicted]++;
      if (predicted === item.label) correct++;
      else misses.push({ text: item.text, expected: item.label, got: predicted });
      if (options.verbose) {
        console.log((predicted === item.label ? "  ok   " : "  MISS ") +
          item.label.padEnd(11) + "-> " + String(predicted).padEnd(11) + '"' + item.text + '"');
      }
    }

    const perTone = {};
    TONE_LIST.forEach(t => {
      const truePos = matrix[t][t];
      const actual = TONE_LIST.reduce((s, p) => s + matrix[t][p], 0);
      const predictedAs = TONE_LIST.reduce((s, a) => s + matrix[a][t], 0);
      perTone[t] = {
        recall: actual ? +(truePos / actual).toFixed(2) : null,
        precision: predictedAs ? +(truePos / predictedAs).toFixed(2) : null
      };
    });

    return {
      total: LABELED_SET.length,
      correct,
      unparsed,
      accuracy: +(correct / LABELED_SET.length).toFixed(3),
      matrix,
      perTone,
      misses
    };
  }

  function printReport(r) {
    console.log("\n=== TONE CALIBRATION REPORT ===");
    console.log("accuracy: " + (r.accuracy * 100).toFixed(1) + "%  (" + r.correct + "/" + r.total
      + ", unparsed " + r.unparsed + ")");
    console.log("\nper-tone (recall / precision):");
    TONE_LIST.forEach(t => {
      const p = r.perTone[t];
      console.log("  " + t.padEnd(11) + (p.recall == null ? " -" : (p.recall * 100).toFixed(0) + "%")
        + " / " + (p.precision == null ? "-" : (p.precision * 100).toFixed(0) + "%"));
    });
    if (r.misses.length) {
      console.log("\nmisses:");
      r.misses.forEach(m => console.log("  [" + m.expected + " -> " + m.got + '] "' + m.text + '"'));
    }
    console.log("\nconfusion matrix (rows = expected, cols = predicted):");
    const head = "            " + TONE_LIST.map(t => t.slice(0, 4).padStart(5)).join("");
    console.log(head);
    TONE_LIST.forEach(a => {
      console.log("  " + a.padEnd(10) + TONE_LIST.map(b => String(r.matrix[a][b]).padStart(5)).join(""));
    });
  }

  /* CLI entry: uses the Anthropic API directly if a key is present. */
  async function cli() {
    const key = (typeof process !== "undefined" && process.env) ? process.env.ANTHROPIC_API_KEY : null;
    if (!key || typeof fetch !== "function") {
      console.log("tone_calibration: set ANTHROPIC_API_KEY (Node 18+) to run against the live API,");
      console.log("or import { runCalibration } and pass any transport(system, user, maxTokens).");
      return;
    }
    const transport = async (system, user, maxTokens) => {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model: process.env.CALIBRATION_MODEL || "claude-sonnet-4-6",
          max_tokens: maxTokens,
          system: system,
          messages: [{ role: "user", content: user }]
        })
      });
      const data = await res.json();
      const block = (data.content || []).find(b => b.type === "text");
      return block ? block.text : "";
    };
    console.log("running " + LABELED_SET.length + " labeled utterances...");
    const report = await runCalibration(transport, { verbose: true });
    printReport(report);
  }

  const api = { runCalibration, printReport, LABELED_SET, TONE_LIST };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    if (typeof require !== "undefined" && require.main === module) cli();
  }
  if (root) root.NPCMindToneCalibration = api;

})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
