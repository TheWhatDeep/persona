/* ============================================================================
   encounter.js — the turn/combat driver: the §10.4 pipeline made concrete, a
   headless two-actor (or N-actor) loop, the no-progress rule, a mechanical
   transcript, and ReplayManifest assembly (spec §10, §13; D4, I1, I5, I6).

   Each actor's turn runs the ONE pipeline:
     intent  = persona.chooseIntent(...)   // the lawyer's case (S4, zero AI)
     verdict = judge.resolve(attempt, ctx)  // the one judge, mechanical (I1)
     diffs   = commitAtomically(verdict)    // bodies mutate once
     facts   = renderFacts(diffs)           // post-commit truths
     applyDiff(mind, diff)                  // bridge, exactly once (I6)

   The judge context carries bodies + repertoires only — never a mind. The
   transcript records the mechanical facts (rolls, effects, resulting state);
   an identical ReplayManifest reproduces it exactly (I5). Prose is not part of
   it — dice never differ, words may.
   ============================================================================ */
"use strict";

const { defaultJudge } = require("./judge.js");
const { commitAtomically, renderFacts } = require("./commit.js");
const { applyDiff } = require("./bridge.js");
const { makeRng } = require("./rng.js");
const { expiryIn } = require("./clock.js");
const { Persona } = require("./persona.js");

const RULESET = "persona-core/1.0.0";

function summarizeVerdict(v) {
  return {
    status: v.status,
    outcomes: (v.outcomes || []).map(o => ({ targetId: o.targetId, result: o.result, rolls: o.rolls }))
  };
}

class Encounter {
  // opts: { actors: [Persona], judge?, seed?, noProgressRounds?, host? }
  constructor(opts) {
    this.actors = opts.actors || [];
    this.byId = {};
    for (const a of this.actors) this.byId[a.instanceId] = a;
    this.judge = opts.judge || defaultJudge;
    this.seed = opts.seed != null ? opts.seed : 0;
    this._rng = makeRng(this.seed);              // the Judge's dice stream (replayable, I5)
    this.host = opts.host || { predicates: {} };
    this.noProgressLimit = opts.noProgressRounds != null ? opts.noProgressRounds : 3;
    this.round = 0;
    this.transcript = [];
    this.flags = {};
    this.status = "active";                        // active | ended | suspended
    this._staleRounds = 0;
    this._lastSig = null;
  }

  _alive(a) {
    const b = a.body;
    return b && !["dead", "downed", "escaped", "yielded"].some(c => b.hasCondition(c));
  }

  // World adapter for commit — bodies, flags, resources, cooldowns. NO minds.
  _world() {
    const self = this;
    return {
      bodyOf: (id) => self.byId[id].body,
      setFlag: (f, v) => { self.flags[f] = v; },
      spendResource: (aid, res, delta) => { const r = self.byId[aid].body.resources[res]; if (r) r.current = Math.max(0, r.current + delta); },
      setCooldown: (aid, actionId, duration) => { const p = self.byId[aid]; p.setCooldown(actionId, expiryIn(p.clock, "round", duration || 1)); }
    };
  }

  // Judge context — bodies + repertoires ONLY (I1: the Judge cannot reach a mind).
  _judgeCtx() {
    const actors = {};
    for (const a of this.actors) actors[a.instanceId] = { body: a.body, repertoire: a._repertoire, tags: ["enemy"] };
    return { actors, rng: this._rng, hostRegistry: this.host.registry };
  }

  _candidatesFor(actor) {
    return this.actors.filter(o => o !== actor).map(o => ({
      id: o.instanceId, kind: "entity", tags: ["enemy"],
      downed: o.body.hasCondition("downed"), yielded: o.body.hasCondition("yielded")
    }));
  }

  _act(actor) {
    const stance = actor.combatStance();
    const intent = actor.chooseIntent({ candidates: this._candidatesFor(actor), host: this.host });
    const attempt = {
      attemptId: `r${this.round}:${actor.instanceId}`,
      actorId: actor.instanceId,
      actionRef: { registry: "persona", actionId: intent.actionId, revision: 1 },
      targetIds: intent.targetIds
    };

    // --- the one pipeline (§10.4) ---
    const verdict = this.judge.resolve(attempt, this._judgeCtx());
    const commit = commitAtomically(verdict, this._world());
    const facts = renderFacts(commit.diffs);
    for (const d of commit.diffs) {
      const victim = d.targetId != null ? this.byId[d.targetId] : null;
      if (victim && victim.mind) applyDiff(victim.mind, d);   // bridge: exactly once (I6)
    }

    this.transcript.push({
      round: this.round,
      actor: actor.instanceId,
      stance: stance.stance,
      intent: { actionId: intent.actionId, targetIds: intent.targetIds },
      verdict: summarizeVerdict(verdict),
      facts,
      state: this.actors.map(a => ({ id: a.instanceId, hp: a.body.hp.current, conditions: a.body.conditions.slice() }))
    });
  }

  runRound() {
    if (this.status !== "active") return this;
    this.round++;
    for (const a of this.actors) {           // array order = fixed initiative (deterministic)
      if (this.status !== "active") break;
      if (!this._alive(a)) continue;
      this._act(a);
      if (this.actors.filter(x => this._alive(x)).length <= 1) this.status = "ended";
    }
    for (const a of this.actors) a.tickRound();   // advance the round clock (expires round cooldowns)
    this._checkNoProgress();
    return this;
  }

  run(maxRounds) {
    const cap = maxRounds != null ? maxRounds : 50;
    while (this.status === "active" && this.round < cap) this.runRound();
    if (this.status === "active") this.status = "ended";
    return this.transcript;
  }

  _checkNoProgress() {
    const sig = JSON.stringify(this.actors.map(a => ({
      hp: a.body.hp.current, c: a.body.conditions.slice().sort(), r: a.body.resources
    })).concat([this.flags]));
    if (sig === this._lastSig) this._staleRounds++;
    else { this._staleRounds = 0; this._lastSig = sig; }
    if (this._staleRounds >= this.noProgressLimit) this.status = "suspended";
  }

  // ReplayManifest (§13): the initial snapshots carry each mind + serialized rng
  // stream; the judge seed carries the dice stream. Identical manifest ⇒
  // identical mechanical transcript (I5).
  manifest() {
    return {
      ruleset: RULESET,
      resolver: { id: this.judge.id, version: this.judge.version },
      initialWorldSnapshot: { actors: this.actors.map(a => a.toJSON()) },
      judgeSeed: this.seed,
      orderedHostInputs: [],
      clockInputs: [],
      rngStreams: this.actors.reduce((m, a) => { m[a.instanceId] = a.rng.toJSON ? a.rng.toJSON() : null; return m; }, {}),
      transportLog: [],
      noProgressRounds: this.noProgressLimit
    };
  }

  // Rebuild an encounter from a manifest and re-run it — for I5 verification.
  static replay(manifest, opts) {
    opts = opts || {};
    const actors = manifest.initialWorldSnapshot.actors.map(snap => Persona.from(snap));
    const enc = new Encounter({ actors, seed: manifest.judgeSeed, noProgressRounds: manifest.noProgressRounds, host: opts.host });
    enc.run(opts.maxRounds);
    return { transcript: enc.transcript, encounter: enc };
  }
}

module.exports = { Encounter, summarizeVerdict, RULESET };
