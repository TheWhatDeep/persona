# Token Audit — results

**(run pending)** — this is a template. No numbers here are real until the tool is
run with at least one provider counter reachable (`ANTHROPIC_API_KEY`, and/or
`gpt-tokenizer` installed, and/or `GEMINI_API_KEY`). Running
`node tools/token_audit.js` with a reachable provider **overwrites this file** with
real, timestamped numbers. With no provider reachable the tool prints structural
(character) counts to stdout and leaves this template as-is.

> **Modeling note.** The engine does one combined classify+voice call per turn today.
> The two flags under test — `twoCallVoicing` (Refactor B) and `statSummary`
> (Refactor A) — are **proposed refactors that do not exist in the engine yet**
> (the two-call turn is deferred to v1.1, spec R9/§14). The `1-call` prompt below is
> the engine's **real captured** output; the other three configs are documented
> transforms of it — see `tools/lib/configs.js`.

---

## Models counted

| family | model | tokenizer | status |
|---|---|---|---|
| claude | `claude-opus-4-8` | count_tokens API (exact, free) | (run pending) |
| gpt | `gpt-4o` | gpt-tokenizer (offline, exact) | (run pending) |
| gemini | `gemini-2.5-flash` | GenAI countTokens (exact) | (run pending) |

## Token table (per provider)

Rows = the four configs; ratio is vs the `1-call` baseline. Output tokens are counted
**once** (the reply generates once, so cost is ~config-independent).

| config | input tokens | ratio vs 1-call | output tokens (once) |
|---|---|---|---|
| `1-call` | (run pending) | 1.000× | (run pending) |
| `1-call+statSummary` | (run pending) | (run pending) | (run pending) |
| `2-call` | (run pending) | (run pending) | (run pending) |
| `2-call+statSummary` | (run pending) | (run pending) | (run pending) |

_(Repeat one table per reachable provider. Never mix tokenizers across families —
a Claude count is not a GPT count is not a Gemini count.)_

## Structural sanity (character counts — NOT tokens)

Populated even with no keys, as a shape check. From the most recent local run of the
build environment (no provider reachable):

| config | round-trips / turn | chars (10-turn script) | chars ratio |
|---|---|---|---|
| `1-call` | 1 | 45140 | 1.000× |
| `1-call+statSummary` | 1 | 48360 | 1.071× |
| `2-call` | 2 | 56579 | 1.253× |
| `2-call+statSummary` | 2 | 59799 | 1.325× |

_Characters are a structural stand-in, not a token count. Real token ratios come from
the per-provider tables above once a counter is reachable._

## How to read this

- **Ratio matters more than absolute numbers** for the config decision: the question is
  "how much more does 2-call / statSummary cost than the 1-call baseline," and the ratio
  answers that independently of provider price.
- `statSummary` should add a small, roughly fixed increment (~150 input tokens/turn,
  target); `2-call` roughly duplicates the character/grounding header, so expect a larger,
  multiplicative jump on input.
- Output tokens are ~flat across configs; the 2-call configs add only a tiny tone-only
  emission in call 1 (~2–4 tokens), not the reply again.
