const { Body, capabilities, isTerminal } = require("../src/body.js");
const { check, summary } = require("./_harness.js");

/* ---- b1: modifiers computed, never stored (§11) ---- */
{
  const b = new Body({ abilities: { STR: 20, DEX: 15, CON: 10, INT: 8, WIS: 7, CHA: 12 } });
  check("b1 mod 20 -> +5", b.modifier("STR") === 5);
  check("b1 mod 15 -> +2", b.modifier("DEX") === 2);
  check("b1 mod 10 -> 0", b.modifier("CON") === 0);
  check("b1 mod 8 -> -1", b.modifier("INT") === -1);
  check("b1 mod 7 -> -2", b.modifier("WIS") === -2);
  check("b1 no stored modifier field", b.toJSON().abilities.str === 20 && b.toJSON().modifiers === undefined);
  check("b1 ability keys canonicalize to lowercase (.pfile)", Object.keys(b.toJSON().abilities).join() === "str,dex,con,int,wis,cha");
}

/* ---- b2: damage — temp absorbs first, floors at 0, downed at 0 (R4) ---- */
{
  const b = new Body({ hp: { current: 10, max: 10, temp: 4 } });
  const d1 = b.applyDamage(3, "slashing", "player");
  check("b2 temp absorbs first", b.hp.temp === 1 && b.hp.current === 10, JSON.stringify(b.hp));
  check("b2 diff attributes attacker", d1.actorId === "player" && d1.damageType === "slashing");

  const d2 = b.applyDamage(20, "fire", "gaunt");
  check("b2 floors at 0 (never negative)", b.hp.current === 0);
  check("b2 0 HP -> downed, not dead (R4)", b.hasCondition("downed") && !b.hasCondition("dead"));
  check("b2 newlyDowned flagged once", d2.newlyDowned === true && d2.conditionsAdded.indexOf("downed") !== -1);

  const d3 = b.applyDamage(5, "fire", "gaunt");
  check("b2 further damage while downed is not newlyDowned", d3.newlyDowned === false);
}

/* ---- b3: heal clears downed above 0, caps at max ---- */
{
  const b = new Body({ hp: { current: 0, max: 8, temp: 0 } });
  b.addCondition("downed");
  const h = b.heal(100, "cleric");
  check("b3 heal caps at max", b.hp.current === 8);
  check("b3 heal clears downed", !b.hasCondition("downed") && h.conditionsRemoved.indexOf("downed") !== -1);
}

/* ---- b4: condition→capability table (§9.1) ---- */
{
  const none = new Body({});
  const cap0 = capabilities(none);
  check("b4 no conditions -> all capable", cap0.mayAct && cap0.maySpeak && cap0.mayAttack && !cap0.terminal);

  const downed = new Body({ conditions: ["downed"] });
  const cd = capabilities(downed);
  check("b4 downed: mayAct false, maySpeak true, mayAttack false",
    cd.mayAct === false && cd.maySpeak === true && cd.mayAttack === false);

  const dead = new Body({ conditions: ["dead"] });
  const cdd = capabilities(dead);
  check("b4 dead: nothing + terminal", !cdd.mayAct && !cdd.maySpeak && !cdd.mayAttack && cdd.terminal);

  const yielded = new Body({ conditions: ["yielded"] });
  check("b4 yielded: mayAttack false only", capabilities(yielded).mayAttack === false && capabilities(yielded).mayAct === true);

  const both = new Body({ conditions: ["downed", "yielded"] });
  const cb = capabilities(both);
  check("b4 combined ANDs (false wins)", cb.mayAct === false && cb.maySpeak === true && cb.mayAttack === false);
}

/* ---- b5: terminal states ---- */
{
  check("b5 dead is terminal", isTerminal(new Body({ conditions: ["dead"] })));
  check("b5 escaped is terminal", isTerminal(new Body({ conditions: ["escaped"] })));
  check("b5 downed is NOT terminal (recoverable)", !isTerminal(new Body({ conditions: ["downed"] })));
}

/* ---- b6: hpFraction + round-trip ---- */
{
  const b = new Body({ hp: { current: 3, max: 12, temp: 0 }, ac: 14, skills: { stealth: 5 } });
  check("b6 hpFraction", Math.abs(b.hpFraction() - 0.25) < 1e-9);
  const b2 = new Body(b.toJSON());
  check("b6 round-trip preserves hp/ac/skills",
    b2.hp.current === 3 && b2.ac === 14 && b2.skills.stealth === 5);
}

summary();
