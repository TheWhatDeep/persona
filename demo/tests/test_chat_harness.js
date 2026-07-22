const { JSDOM } = require("jsdom");
const fs = require("fs");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}
const near = (a, b, eps = 0.05) => Math.abs(a - b) < eps;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const html = fs.readFileSync(require("path").join(__dirname, "../npc_mind_chat.html"), "utf8");

const dom = new JSDOM(html, {
  runScripts: "dangerously",
  url: "https://example.com/",
  beforeParse(window) {
    window.__transportOverride = async (system, user, maxTokens) => {
      if (system.includes("HIERARCHICAL TOPIC TREE")) {
        return JSON.stringify({ topics: [
          { topic: "First contact", summary: "A stranger arrived and was rude.", importance: 3, children: [] }
        ]});
      }
      return JSON.stringify({ tone: "hostile", reply: "Back off. I don't know you." });
    };
    window.__errors = [];
    window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
  }
});
const { window } = dom;
const doc = window.document;

function pressEnter(el) {
  el.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
}

(async () => {
  await wait(300); // boot

  /* ---- h1: boot ---- */
  check("h1 framework loaded", typeof window.NPCMind === "function");
  check("h1 mind booted", !!window.__mind);
  check("h1 moral state starts at character (10)", window.__mind.moralState === 10, window.__mind.moralState);
  check("h1 greeting shown", doc.getElementById("lane").textContent.includes("ruined chapel"));
  check("h1 sidebar rendered with tier chip", doc.getElementById("tierChip").textContent === "neutral");
  check("h1 moral box has bipolar bar + marker",
    doc.getElementById("moralBox").innerHTML.includes("marker"));
  check("h1 act buttons built", doc.getElementById("actBox").querySelectorAll("button").length === 10);

  /* ---- h2: a hostile conversation turn ---- */
  const input = doc.getElementById("msg");
  const moralBefore = window.__mind.moralState;
  const angerBefore = window.__mind.emotions.anger;
  input.value = "you're pathetic and this hovel is worse";
  pressEnter(input);
  await wait(400);

  const laneText = doc.getElementById("lane").textContent;
  check("h2 user message in chat", laneText.includes("pathetic and this hovel"));
  check("h2 NPC reply in chat", laneText.includes("Back off. I don't know you."));
  check("h2 tone tag shown", laneText.includes("read as: hostile"));
  check("h2 anger rose", window.__mind.emotions.anger > angerBefore,
    angerBefore + " -> " + window.__mind.emotions.anger);
  // hostile word: -0.8 * 1.75 * identity(1 - 10/200 = 0.95) = -1.33
  check("h2 morality corroded by the expected amount",
    near(window.__mind.moralState, moralBefore - 1.33, 0.05),
    moralBefore + " -> " + window.__mind.moralState);
  check("h2 sidebar moral number updated",
    doc.getElementById("moralBox").textContent.includes("8.7"),
    (doc.getElementById("moralBox").textContent.match(/-?\d+\.?\d*/g) || []).slice(0,3).join(","));
  check("h2 turn counter updated", doc.getElementById("turnSub").textContent === "turn 1");

  /* ---- h3: topic tree rendered after flush ---- */
  await window.__mind.flushTopicUpdates();
  // re-render happens via callback; give it a beat
  await wait(50);
  check("h3 topic memory rendered", doc.getElementById("topicBox").textContent.includes("First contact"));

  /* ---- h4: host act — harm — big moral drop + emotion spike ---- */
  const moralPreHarm = window.__mind.moralState;
  const harmBtn = Array.from(doc.getElementById("actBox").querySelectorAll("button"))
    .find(b => b.textContent === "Harm");
  harmBtn.click();
  await wait(50);
  // harmed: -8 * 1.75 * identity(0.95) = -13.3 (composed, so no depletion multiplier)
  check("h4 harm corrodes heavily", near(window.__mind.moralState, moralPreHarm - 13.3, 0.1),
    moralPreHarm + " -> " + window.__mind.moralState);
  check("h4 host act logged in chat",
    doc.getElementById("lane").textContent.includes("(host act: you strike her)"));
  check("h4 fear spiked from being struck", window.__mind.emotions.fear > 10, window.__mind.emotions.fear);
  check("h4 sidebar reflects new moral value",
    doc.getElementById("moralBox").textContent.includes(String(Math.round((moralPreHarm - 13.3) * 10) / 10).slice(0, 4)),
    doc.getElementById("moralBox").textContent.slice(0, 120));

  /* ---- h5: reset restores a fresh mind ---- */
  doc.getElementById("resetBtn").click();
  await wait(150);
  check("h5 mind reset to baseline", window.__mind.moralState === 10 && window.__mind.turn === 0,
    "state " + window.__mind.moralState + " turn " + window.__mind.turn);
  check("h5 chat cleared to greeting",
    doc.getElementById("lane").textContent.includes("ruined chapel") &&
    !doc.getElementById("lane").textContent.includes("Back off"));

  /* ---- h6: no page errors ---- */
  check("h6 zero window errors", window.__errors.length === 0, JSON.stringify(window.__errors));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
