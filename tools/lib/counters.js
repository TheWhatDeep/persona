/* ============================================================================
   tools/lib/counters.js — injectable, model-specific token counters
   ============================================================================

   Interface: a counter is
       { family, model, available, reason, count(text) -> number | Promise<number> }

   Counters are model-specific and NOT interchangeable. We NEVER estimate one
   family with another family's tokenizer. If a provider's key or offline
   tokenizer is missing, its counter reports { available:false, reason } and the
   audit skips it gracefully — it never crashes the run.

   Three adapters:
     - Claude  : POST /v1/messages/count_tokens (free, uncharged, exact).
                 Needs ANTHROPIC_API_KEY. Each prompt is counted as one user
                 message, per the task spec.
     - GPT      : gpt-tokenizer (npm), fully offline, exact for OpenAI models.
                 `npm install gpt-tokenizer`. (Chosen over Python tiktoken so the
                 tool stays a single Node process.)
     - Gemini   : Google GenAI SDK countTokens (needs GEMINI_API_KEY).
                 `npm install @google/genai`.

   None of these are dependencies of the shipped framework. They are lazy-required
   here and only under tools/; a missing package is a skipped provider, not a
   build break.
   ============================================================================ */

"use strict";

// ---- Claude: exact, free, network ----------------------------------------
function makeClaudeCounter(opts) {
  opts = opts || {};
  const model = opts.model || "claude-opus-4-8";
  const apiKey = opts.apiKey || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { family: "claude", model, available: false, reason: "ANTHROPIC_API_KEY not set" };
  }
  return {
    family: "claude",
    model,
    available: true,
    async count(text) {
      const res = await fetch("https://api.anthropic.com/v1/messages/count_tokens", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: String(text) }]
        })
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error("claude count_tokens HTTP " + res.status + ": " + body.slice(0, 200));
      }
      const data = await res.json();
      if (typeof data.input_tokens !== "number") {
        throw new Error("claude count_tokens: no input_tokens in response");
      }
      return data.input_tokens;
    }
  };
}

// ---- GPT: exact, offline (gpt-tokenizer) ----------------------------------
function makeGptCounter(opts) {
  opts = opts || {};
  const model = opts.model || "gpt-4o";
  let encoder;
  try {
    // Default export encodes with the tokenizer bundled by the package
    // (o200k_base family for gpt-4o). Encoding noted in the results doc.
    encoder = require("gpt-tokenizer");
  } catch (e) {
    return {
      family: "gpt",
      model,
      available: false,
      reason: "gpt-tokenizer not installed (npm install gpt-tokenizer)"
    };
  }
  if (typeof encoder.encode !== "function") {
    return { family: "gpt", model, available: false, reason: "gpt-tokenizer has no encode()" };
  }
  return {
    family: "gpt",
    model,
    available: true,
    encoding: "gpt-tokenizer default (o200k_base for gpt-4o)",
    count(text) {
      return encoder.encode(String(text)).length;
    }
  };
}

// ---- Gemini: exact, network (Google GenAI SDK) ----------------------------
function makeGeminiCounter(opts) {
  opts = opts || {};
  const model = opts.model || "gemini-2.5-flash";
  const apiKey = opts.apiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return { family: "gemini", model, available: false, reason: "GEMINI_API_KEY not set" };
  }
  let GoogleGenAI;
  try {
    ({ GoogleGenAI } = require("@google/genai"));
  } catch (e) {
    return {
      family: "gemini",
      model,
      available: false,
      reason: "@google/genai not installed (npm install @google/genai)"
    };
  }
  const ai = new GoogleGenAI({ apiKey });
  return {
    family: "gemini",
    model,
    available: true,
    async count(text) {
      const r = await ai.models.countTokens({ model, contents: String(text) });
      const n = r.totalTokens != null ? r.totalTokens : (r.totalTokenCount != null ? r.totalTokenCount : null);
      if (typeof n !== "number") throw new Error("gemini countTokens: no totalTokens in response");
      return n;
    }
  };
}

// ---- Stub: deterministic, no keys (for tests) -----------------------------
// Character length is a stand-in "token" unit. NOT a real tokenizer — used only
// to validate audit LOGIC deterministically. Never written into results docs.
function makeStubCounter(opts) {
  opts = opts || {};
  return {
    family: opts.family || "stub",
    model: opts.model || "char-length-stub",
    available: true,
    isStub: true,
    count(text) {
      return String(text).length;
    }
  };
}

// Build the default real-provider counter set, checking env + optional deps.
function buildDefaultCounters(overrides) {
  overrides = overrides || {};
  return [
    makeClaudeCounter(overrides.claude),
    makeGptCounter(overrides.gpt),
    makeGeminiCounter(overrides.gemini)
  ];
}

module.exports = {
  makeClaudeCounter,
  makeGptCounter,
  makeGeminiCounter,
  makeStubCounter,
  buildDefaultCounters
};
