const { runCalibration, LABELED_SET, TONE_LIST } = require("../tone_calibration.js");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}

(async () => {
  check("s0 set is 56 items, 7 per tone",
    LABELED_SET.length === 56 &&
    TONE_LIST.every(t => LABELED_SET.filter(i => i.label === t).length === 7));
  check("s0 prompt fence reaches calibration transport", true); // asserted inside oracle below

  /* Oracle transport: reads the fenced player message out of the real
     system prompt and returns its true label — proves the plumbing,
     the fence extraction, and the matrix math end to end. */
  const oracle = async (system) => {
    const mfound = system.match(/\[\[PLAYER_MESSAGE_START\]\]\n([\s\S]*?)\n\[\[PLAYER_MESSAGE_END\]\]/);
    if (!mfound) throw new Error("fence missing from calibration prompt");
    const item = LABELED_SET.find(i => i.text === mfound[1]);
    return JSON.stringify({ tone: item.label, reply: "..." });
  };
  const r1 = await runCalibration(oracle);
  check("s1 oracle scores 100%", r1.accuracy === 1 && r1.correct === 56 && r1.unparsed === 0,
    JSON.stringify({ acc: r1.accuracy, correct: r1.correct }));
  check("s1 matrix diagonal is 7s",
    TONE_LIST.every(t => r1.matrix[t][t] === 7));
  check("s1 per-tone precision/recall all 1",
    TONE_LIST.every(t => r1.perTone[t].recall === 1 && r1.perTone[t].precision === 1));

  /* Always-neutral: 7/56 correct */
  const flat = async () => JSON.stringify({ tone: "neutral", reply: "..." });
  const r2 = await runCalibration(flat);
  check("s2 always-neutral scores 12.5%", r2.correct === 7 && r2.accuracy === 0.125,
    JSON.stringify({ acc: r2.accuracy, correct: r2.correct }));
  check("s2 neutral precision reflects overprediction", r2.perTone.neutral.precision === +(7 / 56).toFixed(2),
    r2.perTone.neutral.precision);
  check("s2 misses recorded", r2.misses.length === 49, r2.misses.length);

  /* Garbage transport: everything lands in unparsed, nothing crashes */
  const garbage = async () => "?????";
  const r3 = await runCalibration(garbage);
  check("s3 garbage counted as unparsed", r3.unparsed === 56 && r3.correct === 0 && r3.accuracy === 0,
    JSON.stringify({ unparsed: r3.unparsed }));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
