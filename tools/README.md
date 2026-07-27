# Persona benchmarking tools

Two tools that measure the **token cost** and **latency** of the engine's turn
configs across Claude, GPT, and Gemini, plus a results doc for each. They drive the
real engine (`legacy/npc_mind.js`) through a scripted conversation; they never modify
it.

- **`token_audit.js`** — free / offline. Counts input & output tokens per config, per
  provider. No paid generation (uses a mock transport).
- **`latency_probe.js`** — **costs money**; guarded behind `--live`. Fires real
  streamed turns and measures TTFT, turn wall-clock, and tokens/sec.

---

## ⚠️ The configs are modeled at the tool layer (read this)

The suite benchmarks four turn shapes:

| config | what it is |
|---|---|
| `1-call` | the engine's **real** combined classify+voice prompt (baseline) |
| `1-call+statSummary` | + a compact binned state block prepended to the state brief |
| `2-call` | a lean **classify** call + a full **voice** call (two round trips) |
| `2-call+statSummary` | the two-call voice prompt + the binned state block |

**The engine ships only `1-call` today.** `twoCallVoicing` (Refactor B) and
`statSummary` (Refactor A) are **proposed refactors that do not yet exist in
`legacy/npc_mind.js`** — the two-call action turn is deferred to v1.1 (spec R9 / §14),
and these tools are exactly the "two-call latency/token data from the demo first" the
spec asks for. So:

- `1-call` prompts are **captured verbatim** from the engine (via a transport wrapper).
- The other three are **documented transforms** of that real prompt, built in
  [`lib/configs.js`](lib/configs.js) from the engine's own stable section anchors.
  Nothing is invented; the decomposition throws loudly if the engine wording changes.

When Refactor B lands in the engine for real, replace the modeling in `lib/configs.js`
with a capture of the engine's actual two prompts.

---

## Setup

Requires Node 18+ (uses global `fetch` and web streams). No dependency is added to the
shipped framework — the tool deps below are optional and lazy-loaded; a missing one is a
**skipped provider**, not a crash.

### Environment variables

| var | needed by | notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude token count **and** latency | count_tokens is **free & uncharged**; latency `--live` is paid |
| `OPENAI_API_KEY` | GPT **latency only** | token counting is offline (no key) |
| `GEMINI_API_KEY` | Gemini token count **and** latency | both paid where applicable |

### Optional tool dependencies (install only what you want to measure)

```bash
npm install gpt-tokenizer     # GPT token counting, fully offline
npm install @google/genai     # Gemini token counting
```

- **GPT tokenizer choice:** we use the JS **`gpt-tokenizer`** package (not Python
  `tiktoken`) so the tool stays a single Node process. Its default encoding is
  o200k_base (correct for `gpt-4o`); the encoding used is printed in the results doc.
- Claude counting needs no package — it calls the free `count_tokens` HTTP endpoint.

---

## Running

### Token audit (free / offline)

```bash
node tools/token_audit.js
```

Prints a structural (character) table always, plus an exact token table for every
reachable provider. **Writes `tools/results/token_audit.md` only when at least one
provider counter is reachable**; otherwise the committed template is left untouched.

### Latency probe (dry run — spends nothing)

```bash
node tools/latency_probe.js
```

Prints the plan, provider availability, and a **rough** cost estimate, then exits
without making any calls.

### Latency probe (`--live` — costs money)

```bash
node tools/latency_probe.js --live
node tools/latency_probe.js --live --classify-model=claude-haiku-4-5-20251001
node tools/latency_probe.js --live --turns=4
```

- **`--live`** is the only way to fire real generation. The tool prints the estimated
  cost first; there is no run without this flag.
- **`--classify-model=<id>`** routes the lean classify call (call 1 of the two-call
  turn) to a cheaper/faster model and measures it as its own `2-call+cheapClassify`
  row — the main two-call latency mitigation.
- **`--turns=N`** truncates the script (handy for a cheap smoke test).

Writes `tools/results/latency_probe.md` on a successful `--live` run.

### Tests (no keys, deterministic)

```bash
node tools/tests/test_token_audit.js
```

Validates the audit logic with a char-length **stub** counter: 2-call > 1-call input,
statSummary adds tokens, output is flat across configs, and a missing-key provider is
skipped (not crashed).

---

## Results table template & how to read it

### Token audit

| config | input tokens | ratio vs 1-call | output tokens (once) |
|---|---|---|---|
| `1-call` | … | 1.000× | … |
| `1-call+statSummary` | … | … | … |
| `2-call` | … | … | … |
| `2-call+statSummary` | … | … | … |

**How to read:** for the *config decision*, the **ratio matters more than the absolute
numbers** — it says how much more 2-call / statSummary costs than the baseline,
independent of provider price. Output is ~config-independent (the reply generates once).

### Latency probe

| config | TTFT median | total median | tok/s | clears <500ms | clears <2s |
|---|---|---|---|---|---|
| `1-call` | … | … | … | … | … |
| `2-call` | … | … | … | … | … |
| `2-call+cheapClassify` | … | … | … | … | … |

**How to read:** for *real-time RPG viability*, **latency matters more than tokens**.
A config that clears `<500ms` TTFT is viable even if it costs more tokens. The 2-call
TTFT carries the full classify round trip before the reply starts — the
`cheapClassify` row shows whether a fast classifier buys that back. Watch **p95**, not
just the mean: the worst turns are what players feel.

---

## Layout

```
tools/
  README.md               this file
  token_audit.js          tool 1 — tokens (runAudit core + CLI)
  latency_probe.js        tool 2 — latency (--live gated)
  lib/
    script.js             the fixed ~10-turn conversation + Maren mind factory (seeded)
    prompt_capture.js     mock transport that captures engine prompts (no generation)
    configs.js            the four config prompt shapes (+ honesty note)
    counters.js           injectable token counters: claude / gpt / gemini / stub
  results/
    token_audit.md        template until a real run fills it
    latency_probe.md      template until a real --live run fills it
  tests/
    test_token_audit.js   stub-counter logic tests (no keys)
```
