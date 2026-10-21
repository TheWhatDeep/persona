const { ALGORITHM, makeRng, restoreRng, isSerializableRng } = require("../src/rng.js");
const { check, throws, summary } = require("./_harness.js");

/* ---- range + determinism ---- */
{
  const r = makeRng(42);
  const xs = [];
  for (let i = 0; i < 1000; i++) xs.push(r());
  check("r1 all in [0,1)", xs.every(x => x >= 0 && x < 1));
  const a = makeRng(42), b = makeRng(42);
  check("r1 same seed -> same sequence",
    Array.from({ length: 10 }, () => a()).join(",") === Array.from({ length: 10 }, () => b()).join(","));
  check("r1 different seed -> different sequence", makeRng(1)() !== makeRng(2)());
}

/* ---- serialize / restore is an exact continuation ---- */
{
  const r = makeRng(12345);
  for (let i = 0; i < 5; i++) r();          // advance
  const saved = r.toJSON();
  check("r2 serialization shape", saved.algorithm === ALGORITHM && Number.isFinite(saved.state));

  const contFromLive = [r(), r(), r(), r()]; // continue the original
  const restored = restoreRng(saved);        // restore from the snapshot
  const contFromRestored = [restored(), restored(), restored(), restored()];
  check("r2 restore reproduces the exact continuation",
    contFromLive.join(",") === contFromRestored.join(","),
    contFromLive.join(",") + " vs " + contFromRestored.join(","));
}

/* ---- round-trip through JSON ---- */
{
  const r = makeRng(7); r(); r(); r();
  const wire = JSON.parse(JSON.stringify(r.toJSON()));
  const back = restoreRng(wire);
  check("r3 survives JSON round-trip", back() === restoreRng(r.toJSON())());
}

/* ---- fail closed on foreign / corrupt streams (I5) ---- */
{
  throws("r4 unknown algorithm rejected", () => restoreRng({ algorithm: "xorshift", state: 1 }));
  throws("r4 missing state rejected", () => restoreRng({ algorithm: ALGORITHM }));
  throws("r4 null rejected", () => restoreRng(null));
}

/* ---- helper ---- */
check("r5 serializable rng detected", isSerializableRng(makeRng(1)));
check("r5 plain function not serializable", !isSerializableRng(() => 0.5));

summary();
