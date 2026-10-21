const { Persona } = require("../src/persona.js");
const { disclosureSection, evaluateGate, buildClassifyPrompt, buildVoicePrompt } = require("../src/prompt.js");
const { check, summary } = require("./_harness.js");

const SECRET = "Liss is buried beneath the altar.";
// Authored content (local-authored). The facade's default trust is
// untrusted-import, which would downgrade trusted-model to hybrid (§5.2) — pr7.
function persona(mode, trust) {
  const doc = {
    format: "twd.persona/1", ruleset: "persona-core/1.0.0",
    meta: { name: "Maren", contentVersion: "1.0.0" },
    identity: { characterId: "urn:persona:demo:maren", instanceId: "maren" },
    sheet: {
      name: "Maren", disclosure: mode || "hybrid", background: "caretaker",
      secrets: [{ id: "S3", content: SECRET, gate: { trust: 75, requires: ["reciprocity"] } }]
    },
    body: { abilities: { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 }, hp: { current: 9, max: 9, temp: 0 }, ac: 10, speed: 30, proficiency: 2, saves: {}, skills: {}, conditions: [], resources: {} },
    repertoire: [], mind: { personality: {}, moralCharacter: 0, config: {}, state: null }, runtime: null
  };
  return Persona.from(doc, { instanceId: "maren", seed: 1, trust: trust || "local-authored" });
}

/* ---- pr1: hybrid (default) — sealed shows SHAPE, not content ---- */
{
  const p = persona("hybrid");
  const sec = disclosureSection(p, "stranger", {});      // trust 30 < 75, no reciprocity
  check("pr1 sealed content hidden", sec.indexOf(SECRET) === -1);
  check("pr1 sealed shape present (still haunted)", /sealed, but present/.test(sec), sec);
}

/* ---- pr2: hybrid — earned (trust + reciprocity) reveals content ---- */
{
  const p = persona("hybrid");
  p.mind.relationshipFor("confidant").trust = 80;
  const sealedNoRecip = disclosureSection(p, "confidant", {});                 // trust ok, no reciprocity
  check("pr2 trust alone is not enough (requires reciprocity)", sealedNoRecip.indexOf(SECRET) === -1);
  const open = disclosureSection(p, "confidant", { reciprocity: true });
  check("pr2 trust + reciprocity reveals content", open.indexOf(SECRET) !== -1, open);
}

/* ---- pr3: reveals are one-way, per audience ---- */
{
  const p = persona("hybrid");
  p.discloseTo("S3", "confidant");                        // host/engine records a reveal to one listener
  check("pr3 confidant now sees it regardless of gate", disclosureSection(p, "confidant", {}).indexOf(SECRET) !== -1);
  check("pr3 a different listener still does not", disclosureSection(p, "stranger", {}).indexOf(SECRET) === -1);
}

/* ---- pr4: need-to-know — sealed omits contents AND shape ---- */
{
  const p = persona("need-to-know");
  check("pr4 sealed: no content, no shape", disclosureSection(p, "stranger", {}) === "");
  p.mind.relationshipFor("confidant").trust = 80;
  check("pr4 earned reveals content", disclosureSection(p, "confidant", { reciprocity: true }).indexOf(SECRET) !== -1);
}

/* ---- pr5: trusted-model — everything in-prompt, warning attached ---- */
{
  const p = persona("trusted-model");
  const sec = disclosureSection(p, "stranger", {});
  check("pr5 content present even when unearned", sec.indexOf(SECRET) !== -1);
  check("pr5 no-confidentiality warning present", /NO confidentiality guarantee/.test(sec));
}

/* ---- pr6: evaluateGate directly ---- */
{
  const p = persona("hybrid");
  check("pr6 default trust fails the gate", evaluateGate(p, p.sheet.secrets[0], "x", { reciprocity: true }) === false);
  p.mind.relationshipFor("x").trust = 90;
  check("pr6 trust + token passes", evaluateGate(p, p.sheet.secrets[0], "x", { reciprocity: true }) === true);
  check("pr6 missing token fails", evaluateGate(p, p.sheet.secrets[0], "x", {}) === false);
}

/* ---- pr7: prompts embed disclosure + fence + action whitelist ---- */
{
  const p = persona("hybrid");
  const sys = buildClassifyPrompt(p, "hello", { audience: "stranger" });
  check("pr7 classify prompt fences the player message", sys.indexOf("[[PLAYER_MESSAGE_START]]\nhello\n[[PLAYER_MESSAGE_END]]") !== -1);
  check("pr7 classify prompt carries the sealed shape, not the secret", sys.indexOf(SECRET) === -1 && /sealed, but present/.test(sys));
  const voice = buildVoicePrompt(p, "hello", ["Maren strikes"], { audience: "stranger" });
  check("pr7 voice prompt carries the post-commit facts", voice.indexOf("Maren strikes") !== -1);
}

/* ---- pr7: an untrusted import cannot claim trusted-model (§5.2/§6.3) ---- */
{
  const p = persona("trusted-model", "untrusted-import");
  check("pr7 untrusted trusted-model is downgraded to hybrid", p.sheet.disclosure === "hybrid");
  check("pr7 so the unearned secret stays out of the prompt", disclosureSection(p, "stranger", {}).indexOf(SECRET) === -1);
}

summary();
