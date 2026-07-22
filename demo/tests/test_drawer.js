const { JSDOM } = require("jsdom");
const fs = require("fs");
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const html = fs.readFileSync(require("path").join(__dirname, "../npc_mind_chat.html"), "utf8");
const dom = new JSDOM(html, {
  runScripts: "dangerously", url: "https://example.com/",
  beforeParse(window) {
    window.__transportOverride = async (s) => s.includes("HIERARCHICAL TOPIC TREE")
      ? JSON.stringify({ topics: [] })
      : JSON.stringify({ tone: "neutral", reply: "Mm." });
    window.__errors = [];
    window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
  }
});
const { window } = dom; const doc = window.document;
(async () => {
  await wait(300);
  const sidebar = doc.getElementById("sidebar");
  const backdrop = doc.getElementById("backdrop");
  const menuBtn = doc.getElementById("menuBtn");
  check("d1 drawer elements exist", !!sidebar && !!backdrop && !!menuBtn);
  menuBtn.click();
  check("d2 hamburger opens drawer", sidebar.classList.contains("open") && backdrop.classList.contains("show"));
  backdrop.click();
  check("d3 backdrop closes drawer", !sidebar.classList.contains("open") && !backdrop.classList.contains("show"));
  menuBtn.click(); menuBtn.click();
  check("d4 hamburger toggles both ways", !sidebar.classList.contains("open") && !backdrop.classList.contains("show"));
  check("d5 zero window errors", window.__errors.length === 0, JSON.stringify(window.__errors));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
