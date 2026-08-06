/* ============================================================================
   tests/test_format.js — the version triple (§5.3) and R6 discriminator
   ============================================================================ */
"use strict";

const path = require("path");
const { createSuite } = require(path.join(__dirname, "_harness.js"));
const fmt = require(path.join(__dirname, "..", "src", "format.js"));
const { Findings, CODES, WARNINGS } = require(path.join(__dirname, "..", "src", "errors.js"));

const t = createSuite("format / version triple");

function checkFormat(str) {
  const f = new Findings();
  const parsed = fmt.checkFormat(str, f);
  return { f, parsed };
}
function checkRuleset(str) {
  const f = new Findings();
  const parsed = fmt.checkRuleset(str, f);
  return { f, parsed };
}
function codes(f) {
  return f.items.map((i) => i.code);
}

// --- semver ---------------------------------------------------------------
t.ok("v1 parses valid semver", !!fmt.parseSemver("1.0.0"));
t.ok("v2 rejects two-part version", fmt.parseSemver("1.0") === null);
t.ok("v3 rejects pre-release tag", fmt.parseSemver("1.0.0-beta") === null);
t.ok("v4 rejects leading zeros", fmt.parseSemver("01.0.0") === null);
t.eq("v5 parses components", (() => { const s = fmt.parseSemver("2.13.7"); return [s.major, s.minor, s.patch]; })(), [2, 13, 7]);

// --- format ---------------------------------------------------------------
t.ok("f1 this build's namespace accepted", checkFormat("twd.persona/1").f.ok);
t.ok("f1b canonical form has no warnings", checkFormat("twd.persona/1").f.warnings.length === 0);
t.eq("f1c currentFormat is the finalized discriminator", fmt.currentFormat(), "twd.persona/1");
t.eq("f1d extension is decoupled from the discriminator", fmt.FILE_EXTENSION, ".pfile");

// A foreign namespace still parses (other authors may ship their own), but is
// flagged so a host notices it is not this build's own lineage.
const foreign = checkFormat("com.example.persona/1");
t.ok("f2 foreign namespace parses", foreign.f.ok);
t.ok("f2b foreign namespace warns", codes(foreign.f).indexOf(WARNINGS.FORMAT_UNNAMESPACED) !== -1);

// R6 is finalized: the bare, un-namespaced form is now INVALID.
const bare = checkFormat("persona/1");
t.ok("f3 bare un-namespaced format rejected (R6 finalized)", !bare.f.ok);
t.ok("f4 bare format emits E_FORMAT_INVALID", codes(bare.f).indexOf(CODES.FORMAT_INVALID) !== -1);

// I3: unknown major fails CLOSED
const majorBad = checkFormat("persona/9");
t.ok("f5 unknown format major fails closed", !majorBad.f.ok);
t.ok("f6 unknown format major emits E_FORMAT_UNKNOWN_MAJOR", codes(majorBad.f).indexOf(CODES.FORMAT_UNKNOWN_MAJOR) !== -1);
t.ok("f7 unknown format major returns null", majorBad.parsed === null);

t.ok("f8 malformed format rejected", !checkFormat("garbage").f.ok);
t.ok("f9 wrong format name rejected", !checkFormat("notpersona/1").f.ok);
t.ok("f10 missing format rejected", !checkFormat(undefined).f.ok);
t.ok("f11 numeric format rejected", !checkFormat(42).f.ok);

// pointers are present and correct
t.eq("f12 format error carries a JSON pointer", majorBad.f.errors[0].pointer, "/format");

// --- ruleset --------------------------------------------------------------
t.ok("r1 current ruleset accepted", checkRuleset("persona-core/1.0.0").f.ok);
const rMajor = checkRuleset("persona-core/4.0.0");
t.ok("r2 unknown ruleset major fails closed", !rMajor.f.ok);
t.ok("r3 emits E_RULESET_UNKNOWN_MAJOR", codes(rMajor.f).indexOf(CODES.RULESET_UNKNOWN_MAJOR) !== -1);
t.ok("r4 unknown ruleset name rejected", !checkRuleset("other-core/1.0.0").f.ok);
t.ok("r5 non-semver ruleset rejected", !checkRuleset("persona-core/1").f.ok);
t.ok("r6 minor/patch drift accepted within major", checkRuleset("persona-core/1.9.3").f.ok);

// --- contentVersion -------------------------------------------------------
{
  const f = new Findings();
  fmt.checkContentVersion("1.2.3", f);
  t.ok("c1 valid contentVersion accepted", f.ok);
}
{
  const f = new Findings();
  fmt.checkContentVersion("v1", f);
  t.ok("c2 invalid contentVersion rejected", !f.ok);
  t.eq("c3 contentVersion pointer", f.errors[0].pointer, "/meta/contentVersion");
}
{
  const f = new Findings();
  fmt.checkContentVersion(undefined, f);
  t.ok("c4 missing contentVersion rejected", !f.ok);
}

// --- currentFormat writes what this build supports ------------------------
t.ok("w1 currentFormat parses under its own checker", checkFormat(fmt.currentFormat()).f.ok);
t.ok("w2 currentFormat targets supported major",
  fmt.parseFormat(fmt.currentFormat()).major === fmt.SUPPORTED_FORMAT_MAJOR);

t.done();
