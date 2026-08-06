/* ============================================================================
   tests/test_validate.js — the reference validator against the fixtures (§12)
   ============================================================================
   Data-driven: every file in fixtures/invalid/ must produce its declared error
   code, and the canonical valid fixture must pass clean.
   ============================================================================ */
"use strict";

const path = require("path");
const fs = require("fs");
const { createSuite } = require(path.join(__dirname, "_harness.js"));
const { validate } = require(path.join(__dirname, "..", "src", "validate.js"));
const { CODES, WARNINGS } = require(path.join(__dirname, "..", "src", "errors.js"));

const t = createSuite("reference validator");

const FIX = path.join(__dirname, "..", "fixtures");
const valid = JSON.parse(fs.readFileSync(path.join(FIX, "valid", "maren.pfile"), "utf8"));

function clone(o) { return JSON.parse(JSON.stringify(o)); }
function codesOf(res) { return res.findings.map((f) => f.code); }

/* -------------------- the canonical valid fixture ------------------------ */
{
  const res = validate(valid, { trust: "local-authored" });
  t.ok("v1 canonical fixture validates", res.ok, JSON.stringify(res.errors.slice(0, 3)));
  t.eq("v2 no errors", res.errors.length, 0);
  // The second taboo has no `restrict`, so it must warn (§6.1).
  t.ok("v3 advisory-only taboo warns", codesOf(res).indexOf(WARNINGS.TABOO_ADVISORY_ONLY) !== -1);
  // R6 finalized: the canonical fixture carries the namespaced discriminator,
  // so it must NOT raise the un-namespaced warning.
  t.ok("v4 canonical fixture is namespaced", codesOf(res).indexOf(WARNINGS.FORMAT_UNNAMESPACED) === -1);
  t.eq("v4b canonical fixture format", valid.format, "twd.persona/1");
  t.ok("v5 warnings do not block validity", res.ok && res.warnings.length >= 1);
}

/* -------------------- every invalid fixture ------------------------------ */
const manifest = JSON.parse(fs.readFileSync(path.join(FIX, "invalid", "_manifest.json"), "utf8"));
t.ok("m0 manifest is non-empty", manifest.length >= 15);

manifest.forEach((entry, i) => {
  const doc = JSON.parse(fs.readFileSync(path.join(FIX, "invalid", entry.file), "utf8"));
  const res = validate(doc, { trust: "local-authored" });
  const n = "i" + (i + 1);
  t.ok(n + " " + entry.file + " is rejected", !res.ok);
  t.ok(
    n + "c " + entry.file + " emits " + entry.expect,
    codesOf(res).indexOf(entry.expect) !== -1,
    "got: " + codesOf(res).join(",")
  );
  // Every error must carry a JSON pointer (may be "" only for whole-doc errors).
  t.ok(
    n + "p " + entry.file + " errors carry pointers",
    res.errors.every((e) => typeof e.pointer === "string")
  );
});

/* -------------------- structural guards ---------------------------------- */
{
  const res = validate(null);
  t.ok("s1 null document rejected", !res.ok);
  t.ok("s1c emits E_NOT_OBJECT", codesOf(res).indexOf(CODES.NOT_OBJECT) !== -1);
}
{
  const res = validate([1, 2, 3]);
  t.ok("s2 array document rejected", !res.ok);
}
{
  const res = validate("a string");
  t.ok("s3 string document rejected", !res.ok);
}
{
  const res = validate({}, { trust: "local-authored" });
  t.ok("s4 empty object rejected", !res.ok);
}
{
  const res = validate(valid, { trust: "no-such-mode" });
  t.ok("s5 unknown trust mode rejected", !res.ok);
  t.ok("s5c emits E_TRUST_MODE_INVALID", codesOf(res).indexOf(CODES.TRUST_MODE_INVALID) !== -1);
}

/* -------------------- non-finite numbers (cannot live in a JSON file) ---- */
{
  const d = clone(valid);
  d.body.ac = NaN;
  const res = validate(d, { trust: "local-authored" });
  t.ok("n1 NaN rejected", !res.ok);
  t.ok("n1c emits a finite-number or type error",
    codesOf(res).indexOf(CODES.NUMBER_NOT_FINITE) !== -1 || codesOf(res).indexOf(CODES.TYPE) !== -1);
}
{
  const d = clone(valid);
  d.body.hp.max = Infinity;
  const res = validate(d, { trust: "local-authored" });
  t.ok("n2 Infinity rejected", !res.ok);
}

/* -------------------- trust budgets (§5.2) ------------------------------- */
{
  const d = clone(valid);
  // 7000 chars: under the local-authored prose cap, over the untrusted one.
  d.sheet.background = "x".repeat(7000);
  const loose = validate(d, { trust: "local-authored" });
  const strict = validate(d, { trust: "untrusted-import" });
  t.ok("b1 long prose ok for local-authored", loose.ok, JSON.stringify(loose.errors.slice(0, 2)));
  t.ok("b2 long prose rejected for untrusted-import", !strict.ok);
  t.ok("b2c emits E_LIMIT_STRING", codesOf(strict).indexOf(CODES.LIMIT_STRING) !== -1);
}
{
  const d = clone(valid);
  d.sheet.goals = new Array(100).fill({ id: "g", text: "x" });
  const strict = validate(d, { trust: "untrusted-import" });
  t.ok("b3 over-long list rejected for untrusted-import", !strict.ok);
  t.ok("b3c emits E_LIMIT_LIST", codesOf(strict).indexOf(CODES.LIMIT_LIST) !== -1);
}
{
  const d = clone(valid);
  // Build a deeply nested namespaced blob to trip the depth limit.
  let deep = { leaf: true };
  for (let i = 0; i < 20; i++) deep = { ["level" + i]: deep };
  d["x-deep"] = deep;
  const strict = validate(d, { trust: "untrusted-import" });
  t.ok("b4 excessive nesting rejected", !strict.ok);
  t.ok("b4c emits E_LIMIT_DEPTH", codesOf(strict).indexOf(CODES.LIMIT_DEPTH) !== -1);
}
{
  const d = clone(valid);
  d.sheet.disclosure = "trusted-model";
  const strict = validate(d, { trust: "untrusted-import" });
  t.ok("b5 trusted-model on an untrusted import warns",
    codesOf(strict).indexOf(WARNINGS.TRUST_CAPABILITY_STRIPPED) !== -1);
}

/* -------------------- ConditionExpr specifics ---------------------------- */
{
  const d = clone(valid);
  d.sheet.taboos[0].restrict = { all: [{ any: [{ actionIn: ["accept"] }, { targetHasAnyTag: ["key"] }] }] };
  t.ok("ce1 nested all/any accepted", validate(d, { trust: "local-authored" }).ok);
}
{
  const d = clone(valid);
  d.sheet.taboos[0].restrict = { all: [] };
  t.ok("ce2 empty combinator rejected", !validate(d, { trust: "local-authored" }).ok);
}
{
  const d = clone(valid);
  d.sheet.taboos[0].restrict = {};
  t.ok("ce3 empty expr rejected", !validate(d, { trust: "local-authored" }).ok);
}
{
  const d = clone(valid);
  d.sheet.taboos[0].restrict = { all: [{ actorHasCondition: "vibing" }] };
  const res = validate(d, { trust: "local-authored" });
  t.ok("ce4 unknown condition in expr rejected", !res.ok);
  t.ok("ce4c emits E_CONDITION_UNKNOWN", codesOf(res).indexOf(CODES.CONDITION_UNKNOWN) !== -1);
}

/* -------------------- duplicate ids across sheet lists ------------------- */
{
  const d = clone(valid);
  d.sheet.lies.push({ id: "no_family", line: "duplicate id" });
  const res = validate(d, { trust: "local-authored" });
  t.ok("dup1 duplicate lie id rejected", !res.ok);
  t.ok("dup1c emits E_ID_DUPLICATE", codesOf(res).indexOf(CODES.ID_DUPLICATE) !== -1);
}
{
  const d = clone(valid);
  d.sheet.secrets.push(clone(d.sheet.secrets[0]));
  const res = validate(d, { trust: "local-authored" });
  t.ok("dup2 duplicate secret id rejected", !res.ok);
}

/* -------------------- the README example must stay true ------------------ */
// The public README documents a .pfile inline. If the schema and the docs ever
// drift apart, a developer copying that block gets a file the engine rejects —
// so the documented example is a test subject, not decoration.
{
  const md = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const block = /```JSON\s*([\s\S]*?)```/i.exec(md);
  t.ok("rd1 README contains a JSON example block", !!block);
  if (block) {
    let doc = null;
    let parseErr = null;
    try { doc = JSON.parse(block[1]); } catch (e) { parseErr = e; }
    t.ok("rd2 README example parses as JSON", !!doc, parseErr && parseErr.message);
    if (doc) {
      const res = validate(doc, { trust: "local-authored" });
      t.ok(
        "rd3 README example validates against the real validator",
        res.ok,
        res.errors.map((e) => e.code + "@" + e.pointer).join(", ")
      );
      t.eq("rd4 README example uses the finalized discriminator", doc.format, "twd.persona/1");
    }
  }
}

t.done();
