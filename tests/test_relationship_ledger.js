const { Mind } = require("../src/mind.js");
const { check, summary } = require("./_harness.js");

const mock = () => async (s) => s.includes("HIERARCHICAL TOPIC TREE")
  ? JSON.stringify({ topics: [] }) : JSON.stringify({ tone: "neutral", reply: "Mm." });
const mk = () => new Mind({ transport: mock() });

/* ============================== relationship map ============================ */

/* ---- rl1: legacy view preserved (mind.relationship is the player entry) ---- */
{
  const m = mk();
  check("rl1 default relationship readable", m.relationship.trust === 30 && m.relationship.patience === 70);
  m.relationship.trust = 55;
  check("rl1 mutation writes through the getter", m.relationships.player.values.trust === 55);
  check("rl1 player anchor initialized to resting values", m.relationships.player.anchor.trust === 30);
}

/* ---- rl2: stimuli are actor-attributed ---- */
{
  const m = mk();
  m.applyStimulus("harmed", 1, "gaunt");
  check("rl2 acting actor's entry changed", m.relationshipFor("gaunt").trust === 20 && m.relationshipFor("gaunt").liking === 32,
    JSON.stringify(m.relationshipFor("gaunt")));
  check("rl2 player entry untouched", m.relationship.trust === 30 && m.relationship.liking === 40);
}

/* ---- rl3: major act moves the anchor; live drifts toward it ---- */
{
  const m = mk();
  m.applyStimulus("harmed", 1, "ally");   // liking 40->32 live, anchor 40->36
  const e = m.relationships.ally;
  check("rl3 live moved by the act", e.values.liking === 32, e.values.liking);
  check("rl3 anchor resettled part-way (0.5 share)", e.anchor.liking === 36, e.anchor.liking);
  m.driftRelationships(0.5);              // 32 + (36-32)*0.5 = 34
  check("rl3 live drifts toward anchor", e.values.liking === 34, e.values.liking);
}

/* ---- rl4: drift is a no-op at rest (live == anchor) ---- */
{
  const m = mk();
  m.driftRelationships();
  check("rl4 resting relationship unchanged by drift", m.relationship.trust === 30 && m.relationship.liking === 40);
}

/* ---- rl5: eviction — only neutral-anchor, unseen, non-default entries ---- */
{
  const m = mk();
  m.relationshipFor("stranger");            // neutral entry, lastSeen turn 0
  m.applyStimulus("gifted", 1, "friend");   // moves friend's anchor off-neutral
  m.pruneRelationships(100, 10);            // now=100, maxAge=10
  check("rl5 neutral stale stranger evicted", !m.relationships.stranger);
  check("rl5 anchored friend retained (forget only the forgettable)", !!m.relationships.friend);
  check("rl5 default actor never evicted", !!m.relationships.player);
}

/* ---- rl6: full map (anchors + lastSeen) round-trips ---- */
{
  const m = mk();
  m.applyStimulus("gifted", 1, "friend");
  m.noteActorSeen("friend", 5);
  const m2 = Mind.deserialize({ transport: mock() }, JSON.parse(JSON.stringify(m.serialize())));
  check("rl6 map restored", m2.relationshipFor("friend").liking === m.relationshipFor("friend").liking);
  check("rl6 anchor restored", m2.relationships.friend.anchor.liking === m.relationships.friend.anchor.liking);
  check("rl6 lastSeen restored", m2.relationships.friend.lastSeen === 5);
  check("rl6 legacy player values still restored", m2.relationship.trust === 30);
}

/* ================================= ledger =================================== */

/* ---- lg1: flag + render ---- */
{
  const m = mk();
  m.flagLedgerEvent("violence_received", { actorId: "gaunt" });
  const rendered = m.renderLedger();
  check("lg1 header present", rendered.indexOf("THINGS YOU WILL NOT FORGET") === 0);
  check("lg1 engine-templated line with actor", rendered.indexOf("attacked by gaunt") !== -1, rendered);
}

/* ---- lg2: hard cap 12, lowest-importance oldest evicts first (R10) ---- */
{
  const m = mk();
  for (let i = 0; i < 12; i++) m.flagLedgerEvent("violence_received");  // importance 5
  m.flagLedgerEvent("yield");                                          // importance 3
  check("lg2 cap holds at 12", m.ledger.length === 12);
  check("lg2 lower-importance newcomer evicted, not a high one",
    !m.ledger.some(e => e.kind === "yield"));
}

/* ---- lg3: no immortal class — even old high-importance entries can evict ---- */
{
  const m = mk();
  const first = m.flagLedgerEvent("composure_break");  // importance 5, oldest
  for (let i = 0; i < 12; i++) m.flagLedgerEvent("violence_received"); // 12 more importance 5
  check("lg3 cap holds", m.ledger.length === 12);
  check("lg3 oldest same-importance entry evicted (no immortals)",
    !m.ledger.some(e => e.seq === first.seq));
}

/* ---- lg4: ordering importance-desc then recency ---- */
{
  const m = mk();
  m.flagLedgerEvent("yield");            // imp 3, seq 0
  m.flagLedgerEvent("composure_break");  // imp 5, seq 1
  m.flagLedgerEvent("reveal");           // imp 4, seq 2
  check("lg4 highest importance first", m.ledger[0].kind === "composure_break");
  check("lg4 then next importance", m.ledger[1].kind === "reveal");
  check("lg4 lowest importance last", m.ledger[2].kind === "yield");
}

/* ---- lg5: ledger round-trips with its sequence counter ---- */
{
  const m = mk();
  m.flagLedgerEvent("downed");
  m.flagLedgerEvent("reveal");
  const m2 = Mind.deserialize({ transport: mock() }, JSON.parse(JSON.stringify(m.serialize())));
  check("lg5 ledger entries restored", m2.ledger.length === 2);
  check("lg5 seq counter restored (no collisions after reload)", m2._ledgerSeq === m._ledgerSeq);
  const next = m2.flagLedgerEvent("yield");
  check("lg5 new seq strictly increases", next.seq === m._ledgerSeq);
}

summary();
