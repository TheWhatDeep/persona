const { JSDOM } = require("jsdom");
const fs = require("fs");

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const html = fs.readFileSync(require("path").join(__dirname, "../npc_mind_chat.html"), "utf8");

// Oracle-ish transport: calibration prompts get the true label read out of
// the fence; dialogue turns get a fixed kind reply; topic calls get a tree.
const LABELS = {};
const dom = new JSDOM(html, {
  runScripts: "dangerously", url: "https://example.com/",
  beforeParse(window) {
    window.__transportOverride = async (system) => {
      if (system.includes("HIERARCHICAL TOPIC TREE")) return JSON.stringify({ topics: [] });
      const m = system.match(/\[\[PLAYER_MESSAGE_START\]\]\n([\s\S]*?)\n\[\[PLAYER_MESSAGE_END\]\]/);
      const text = m ? m[1] : "";
      if (LABELS[text]) return JSON.stringify({ tone: LABELS[text], reply: "..." });
      return JSON.stringify({ tone: "kind", reply: "That's... kind of you to say." });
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
  await wait(300);

  /* ---- p1: session logging ---- */
  const input = doc.getElementById("msg");
  input.value = "you keep this place beautifully";
  pressEnter(input);
  await wait(300);
  check("p1 turn logged", window.__log.length === 1 && window.__log[0].kind === "turn",
    JSON.stringify(window.__log[0] || {}).slice(0, 100));
  check("p1 log has tone/reply/state", window.__log[0].tone === "kind" &&
    window.__log[0].reply.includes("kind of you") && typeof window.__log[0].state.moral === "number");

  const harmBtn = Array.from(doc.getElementById("actBox").querySelectorAll("button"))
    .find(b => b.textContent === "Harm");
  harmBtn.click();
  await wait(50);
  check("p1 act logged with state", window.__log.length === 2 && window.__log[1].kind === "act" &&
    window.__log[1].act === "harmed" && window.__log[1].state.moral < 10);

  /* ---- p2: export modal ---- */
  doc.getElementById("exportBtn").click();
  await wait(50);
  check("p2 modal opens", doc.getElementById("logModal").hidden === false);
  const exported = doc.getElementById("logText").value;
  check("p2 export contains the turn and act", exported.includes("kind of you") && exported.includes("harmed"));
  check("p2 export has final state", exported.includes("finalState"));
  doc.getElementById("logCloseBtn").click();
  check("p2 modal closes", doc.getElementById("logModal").hidden === true);

  /* ---- p3: famished scenario ---- */
  doc.getElementById("famishedBtn").click();
  await wait(150);
  check("p3 famished mind booted", window.__mind.needs.hunger === 78 && window.__mind.needs.thirst === 55,
    "hunger " + window.__mind.needs.hunger);
  check("p3 log cleared on scenario boot", window.__log.length === 0);
  check("p3 scenario notice shown", doc.getElementById("lane").textContent.includes("hasn't eaten"));
  check("p3 dominant need is hunger", window.__mind.dominantNeed() === "hunger");

  /* ---- p4: in-browser calibration with oracle transport ---- */
  const CAL = window.NPCMindToneCalibration;
  check("p4 calibration module loaded", !!CAL && CAL.LABELED_SET.length === 56);
  CAL.LABELED_SET.forEach(i => { LABELS[i.text] = i.label; });
  doc.getElementById("calBtn").click();
  // 56 sequential mocked calls resolve fast
  for (let i = 0; i < 100 && doc.getElementById("calStatus").textContent !== "done — log it with Export."; i++) {
    await wait(50);
  }
  check("p4 calibration completed", doc.getElementById("calStatus").textContent.startsWith("done"),
    doc.getElementById("calStatus").textContent);
  check("p4 oracle scores 100%", doc.getElementById("calResults").textContent.includes("accuracy 100.0%"),
    doc.getElementById("calResults").textContent.slice(0, 60));
  check("p4 per-tone table rendered", doc.getElementById("calResults").querySelectorAll("tr").length === 9);
  check("p4 calibration logged", window.__log.some(e => e.kind === "calibration" && e.report.accuracy === 1));

  /* ---- p4b: Maren full-history boot ---- */
  doc.getElementById("marenBtn").click();
  await wait(150);
  check("p4b Maren persona loaded", window.__mind.persona.includes("Liss") &&
    window.__mind.persona.includes("DISCLOSURE DISCIPLINE"));
  check("p4b log cleared on Maren boot", window.__log.length === 0);
  check("p4b scenario notice shown", doc.getElementById("lane").textContent.includes("gated behind trust"));

  /* ---- p5: no page errors ---- */
  check("p5 zero window errors", window.__errors.length === 0, JSON.stringify(window.__errors));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
