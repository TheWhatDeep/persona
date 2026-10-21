const { nullTransport, recordingTransport, replayTransport, mockTransport, NULL_RESPONSE } = require("../src/transport.js");
const { check, summary } = require("./_harness.js");

(async () => {
  /* ---- t1: the normative null transport ---- */
  {
    const out = JSON.parse(await nullTransport("sys", "user", 100));
    check("t1 null transport is neutral/null/null", out.tone === "neutral" && out.reply === null && out.intent === null);
    check("t1 flagged isNull", nullTransport.isNull === true);
    check("t1 NULL_RESPONSE exported", NULL_RESPONSE.tone === "neutral");
  }

  /* ---- t2: recording wrapper logs calls + passes through ---- */
  {
    const inner = mockTransport({ tone: "kind", reply: "Hi." });
    const rec = recordingTransport(inner);
    const out = await rec("SYS", "USER", 42);
    check("t2 passes inner output through", JSON.parse(out).reply === "Hi.");
    check("t2 records the call", rec.log.length === 1 && rec.log[0].system === "SYS" && rec.log[0].maxTokens === 42);
    check("t2 records the output", JSON.parse(rec.log[0].output).tone === "kind");
  }

  /* ---- t3: replay transport replays the log, then fails closed ---- */
  {
    const log = [{ output: JSON.stringify({ reply: "one" }) }, { output: JSON.stringify({ reply: "two" }) }];
    const rp = replayTransport(log);
    check("t3 replays in order", JSON.parse(await rp()).reply === "one" && JSON.parse(await rp()).reply === "two");
    let threw = false;
    try { await rp(); } catch (e) { threw = /exhausted/.test(e.message); }
    check("t3 exhausted replay is a hard error (divergence)", threw);
  }

  /* ---- t4: mock routing helper ---- */
  {
    const t = mockTransport((sys) => sys.includes("VOICE") ? { reply: "spoken" } : { tone: "neutral", intent: null });
    check("t4 routes by prompt content", JSON.parse(await t("...VOICE...", "u")).reply === "spoken");
    check("t4 default branch", JSON.parse(await t("classify", "u")).tone === "neutral");
  }

  summary();
})();
