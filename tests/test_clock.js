const { newClock, tickClock, advanceHours, startSession, expiryIn, isLive, isExpired } = require("../src/clock.js");
const { check, throws, summary } = require("./_harness.js");

/* ---- construction + defaults ---- */
{
  const c = newClock();
  check("c1 defaults", c.turn === 0 && c.round === 0 && c.elapsedHours === 0 && c.sessionId === "session-1");
  const c2 = newClock({ turn: 3, sessionId: "s9" });
  check("c1 partial init", c2.turn === 3 && c2.sessionId === "s9" && c2.round === 0);
}

/* ---- domains never conflated ---- */
{
  let c = newClock();
  c = tickClock(c, "turn");
  check("c2 turn increments alone", c.turn === 1 && c.round === 0 && c.elapsedHours === 0);
  c = tickClock(c, "round", 2);
  check("c2 round increments alone", c.round === 2 && c.turn === 1 && c.elapsedHours === 0);
  c = advanceHours(c, 5);
  check("c2 hours advance alone", c.elapsedHours === 5 && c.turn === 1 && c.round === 2);
  throws("c2 tickClock rejects hours domain", () => tickClock(c, "hours"));
}

/* ---- advanceHours guards ---- */
{
  const c = newClock();
  throws("c3 negative hours rejected", () => advanceHours(c, -1));
  throws("c3 non-finite hours rejected", () => advanceHours(c, Infinity));
  check("c3 zero hours allowed", advanceHours(c, 0).elapsedHours === 0);
  check("c3 fractional hours allowed", advanceHours(c, 1.5).elapsedHours === 1.5);
}

/* ---- session roll ---- */
{
  let c = newClock({ round: 4 });
  c = startSession(c, "session-2");
  check("c4 session id set", c.sessionId === "session-2");
  check("c4 round resets on new session", c.round === 0);
}

/* ---- expiry per domain ---- */
{
  const c = newClock({ turn: 5, round: 2, elapsedHours: 10, sessionId: "S" });
  const turnExp = expiryIn(c, "turn", 3);      // at turn 8
  check("c5 turn expiry live before target", isLive(turnExp, c));
  check("c5 turn expiry dead at/after target", isExpired(turnExp, newClock({ turn: 8 })));

  const hourExp = expiryIn(c, "hours", 6);     // at 16h
  check("c5 hour expiry live before", isLive(hourExp, newClock({ elapsedHours: 15 })));
  check("c5 hour expiry dead after", isExpired(hourExp, newClock({ elapsedHours: 16 })));

  const roundExp = expiryIn(c, "round", 1);    // at round 3
  check("c5 round expiry independent of turns/hours",
    isExpired(roundExp, newClock({ round: 3, turn: 0, elapsedHours: 0 })));

  const sessExp = expiryIn(c, "session");
  check("c5 session expiry live in same session", isLive(sessExp, newClock({ sessionId: "S" })));
  check("c5 session expiry dead in new session", isExpired(sessExp, newClock({ sessionId: "S2" })));
}

/* ---- no expiry = permanent ---- */
check("c6 null expiry is permanent", isLive(null, newClock({ turn: 9999 })));

summary();
