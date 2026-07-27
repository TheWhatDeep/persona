# Latency Probe — results

**(run pending)** — this is a template. The latency probe fires **real, paid**
streamed turns and only runs under `--live` with at least one provider key present.
A successful `--live` run **overwrites this file** with real, timestamped numbers.
Without `--live` (or with no keys) nothing is spent and this template is left as-is.

**Targets:** TTFT text `<500ms` · TTFT voice `<250ms` · turn total `<2000ms`
(cloud incumbents such as Convai are criticized for ~2s turn times in action-RPGs).

> TTFT here means **time to first token of the visible reply**. For `2-call`, the reply
> cannot begin until the classify call returns, so its TTFT = classify(total) +
> voice(TTFT). Routing the lean classify call to a cheaper/faster model
> (`--classify-model`) is the main mitigation and gets its own row.

---

## Per provider

Fill one block per reachable provider. `2-call+cheapClassify` appears only when the run
used `--classify-model=<id>`.

### claude (`claude-opus-4-8`)

| config | TTFT mean | TTFT median | TTFT p95 | total mean | total median | total p95 | tok/s median | clears <500ms | clears <2s | errors |
|---|---|---|---|---|---|---|---|---|---|---|
| `1-call` | (run pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) |
| `2-call` | (run pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) |
| `2-call+cheapClassify` | (run pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) | (pending) |

### gpt (`gpt-4o`)

| config | TTFT median | total median | tok/s median | clears <500ms | clears <2s |
|---|---|---|---|---|---|
| `1-call` | (run pending) | (run pending) | (run pending) | (run pending) | (run pending) |
| `2-call` | (run pending) | (run pending) | (run pending) | (run pending) | (run pending) |

### gemini (`gemini-2.5-flash`)

| config | TTFT median | total median | tok/s median | clears <500ms | clears <2s |
|---|---|---|---|---|---|
| `1-call` | (run pending) | (run pending) | (run pending) | (run pending) | (run pending) |
| `2-call` | (run pending) | (run pending) | (run pending) | (run pending) | (run pending) |

## How to read this

- **Latency, not tokens, decides real-time RPG viability.** A 2-call config that clears
  `<500ms` TTFT is viable even if it costs more input tokens than 1-call.
- The 2-call TTFT includes the full classify round trip before the reply can begin.
  Watch the `2-call+cheapClassify` row: if a fast classifier pulls its TTFT back under
  the bar, two-call turns become viable; if not, the extra round trip is the blocker.
- p95, not just the mean, is what players feel — a config with a good mean but a p95 over
  2s will still read as "laggy" in the worst turns.
