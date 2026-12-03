'use strict';
// Agents and position features shared by experiments E and F.
// NOTE: every agent here sees the FULL simulator state (both teams' sets). That isolates the
// search/evaluation question from the hidden-information question; it is not how a live tool would run.
const C = require('./common');
const S = require('./search');
const CB = require('./calcbridge');

function bestDamage(battle, att, def) {
  // best expected damage (fraction of defender max HP) over attacker's usable damaging moves
  let best = 0, bestIdx = -1;
  if (!att || !def || att.fainted || def.fainted) return { best, bestIdx };
  att.moveSlots.forEach((ms, i) => {
    if (ms.pp <= 0 || ms.disabled) return;
    const mv = battle.dex.moves.get(ms.id);
    if (mv.category === 'Status') return;
    let e = 0;
    try { e = CB.expectedPct(battle, att, def, ms.id) || 0; } catch (err) { e = 0; }
    e *= (mv.accuracy === true ? 1 : mv.accuracy / 100);
    if (e > best) { best = e; bestIdx = i; }
  });
  return { best, bestIdx };
}

const FEATURES = ['hp_sum', 'alive', 'active_hp', 'statused', 'rocks', 'spikes', 'tspikes', 'web', 'screens',
  'off_boost', 'def_boost', 'spe_boost', 'faster', 'best_dmg', 'can_ko', 'ko_first', 'tera_left'];
function sideFeatures(battle, me, opp) {
  const a = me.active[0], o = opp.active[0];
  const f = {};
  f.hp_sum = C.hpFrac(me);
  f.alive = C.alive(me) / me.pokemon.length;
  f.active_hp = a && !a.fainted ? a.hp / a.maxhp : 0;
  f.statused = me.pokemon.filter(p => !p.fainted && p.status).length / me.pokemon.length;
  f.rocks = me.sideConditions.stealthrock ? 1 : 0;
  f.spikes = me.sideConditions.spikes ? me.sideConditions.spikes.layers / 3 : 0;
  f.tspikes = me.sideConditions.toxicspikes ? me.sideConditions.toxicspikes.layers / 2 : 0;
  f.web = me.sideConditions.stickyweb ? 1 : 0;
  f.screens = (me.sideConditions.reflect ? 1 : 0) + (me.sideConditions.lightscreen ? 1 : 0) + (me.sideConditions.auroraveil ? 2 : 0);
  f.off_boost = a ? Math.max(a.boosts.atk, a.boosts.spa) / 6 : 0;
  f.def_boost = a ? (a.boosts.def + a.boosts.spd) / 12 : 0;
  f.spe_boost = a ? a.boosts.spe / 6 : 0;
  let sa = 0, so = 0; try { sa = a.getActionSpeed(); so = o.getActionSpeed(); } catch (e) { /* fainted */ }
  f.faster = sa > so ? 1 : sa < so ? 0 : 0.5;
  const bd = bestDamage(battle, a, o);
  f.best_dmg = Math.min(bd.best, 1.5);
  const oHp = o && !o.fainted ? o.hp / o.maxhp : 1;
  f.can_ko = bd.best >= oHp ? 1 : 0;
  f.ko_first = f.can_ko && f.faster === 1 ? 1 : 0;
  f.tera_left = me.pokemon.some(p => p.canTerastallize) ? 1 : 0;
  return f;
}
// Antisymmetric feature vector from p1's point of view (p1 minus p2).
function features(battle) {
  const x = sideFeatures(battle, battle.p1, battle.p2), y = sideFeatures(battle, battle.p2, battle.p1);
  return FEATURES.map(k => x[k] - y[k]);
}
// Learned evaluator: logistic model on the antisymmetric features, no intercept. Output in [-1, 1].
function makeLearnedEval(weights) {
  return function (battle) {
    if (battle.ended) return battle.winner === 'P1' ? 1 : battle.winner === 'P2' ? -1 : 0;
    const f = features(battle); let z = 0;
    for (let i = 0; i < f.length; i++) z += weights[i] * f[i];
    return 2 / (1 + Math.exp(-z)) - 1;
  };
}

// ---- policies: (battle, sideid, rnd) -> choice string
function randomPolicy(battle, sid, rnd) {
  const c = C.legalChoices(battle, sid, { gimmicks: false });
  return c[Math.floor(rnd() * c.length)];
}
function maxDamagePolicy(battle, sid, rnd, eps = 0) {
  const c = C.legalChoices(battle, sid, { gimmicks: false });
  if (!c.length) return null;
  if (eps && rnd() < eps) return c[Math.floor(rnd() * c.length)];
  const me = battle[sid], opp = me.foe;
  const moves = c.filter(x => x.startsWith('move'));
  if (!moves.length) {
    // forced switch: send in the teammate with the best damage into the opposing active
    let best = c[0], bv = -1;
    for (const ch of c) { const p = me.pokemon[+ch.split(' ')[1] - 1]; const v = bestDamage(battle, p, opp.active[0]).best; if (v > bv) { bv = v; best = ch; } }
    return best;
  }
  const bd = bestDamage(battle, me.active[0], opp.active[0]);
  const want = `move ${bd.bestIdx + 1}`;
  return moves.includes(want) ? want : moves[Math.floor(rnd() * moves.length)];
}
// One-turn simulator search: evaluate every joint action once (one RNG seed), solve the matrix game,
// play the action with the best value against the opponent's equilibrium mix.
// If oppModel is given, the opponent's action is PREDICTED by that policy instead of treated as adversarial:
// the search then only evaluates its own actions against the predicted reply (a best response to a model).
function makeSearchPolicy(evalFn, samples = 1, oppModel = null) {
  return function (battle, sid, rnd) {
    const mine = C.legalChoices(battle, sid, { gimmicks: false });
    if (!mine.length) return null;
    const other = sid === 'p1' ? 'p2' : 'p1';
    const theirs = C.legalChoices(battle, other, { gimmicks: false });
    if (mine.length === 1) return mine[0];
    const str = C.snapshot(battle);
    const sign = sid === 'p1' ? 1 : -1;
    let opp = theirs.length ? theirs : [null];
    if (oppModel && theirs.length) { const guess = oppModel(battle, other, C.mulberry32(battle.turn * 7919 + 13)); if (theirs.includes(guess)) opp = [guess]; }
    const M = mine.map(a => opp.map(b => {
      let t = 0, n = 0;
      for (let s = 0; s < samples; s++) {
        const seed = C.seed4(Math.floor(rnd() * 1e9));
        const v = sid === 'p1' ? S.evalPair(str, a, b, seed, evalFn) : S.evalPair(str, b, a, seed, evalFn);
        if (!Number.isNaN(v)) { t += sign * v; n++; }
      }
      return n ? t / n : -1;
    }));
    if (opp.length === 1) { const r = M.map(row => row[0]); return mine[r.indexOf(Math.max(...r))]; }
    const sol = S.solveMatrix(M, 300);
    const vs = M.map(row => row.reduce((p, q, j) => p + q * sol.col[j], 0));
    return mine[vs.indexOf(Math.max(...vs))];
  };
}

// Play one game. Returns 'p1' | 'p2' | 'tie'. onState(battle) is called at every move request (for data collection).
function playGame(format, t1, t2, seedN, pol1, pol2, onState, maxTurns = 250) {
  const battle = C.makeBattle(format, t1, t2, C.seed4(seedN));
  const r1 = C.mulberry32(seedN * 3 + 1), r2 = C.mulberry32(seedN * 5 + 2);
  if (battle.requestState === 'teampreview') C.step(battle, 'default', 'default');
  while (!battle.ended && battle.turn < maxTurns) {
    if (onState && battle.requestState === 'move') onState(battle);
    const need1 = C.legalChoices(battle, 'p1').length > 0, need2 = C.legalChoices(battle, 'p2').length > 0;
    let c1 = need1 ? pol1(battle, 'p1', r1) : null, c2 = need2 ? pol2(battle, 'p2', r2) : null;
    try { C.step(battle, c1, c2); }
    catch (e) { // fall back to a legal default rather than aborting the game
      battle.undoChoice('p1'); battle.undoChoice('p2');
      const d1 = need1 ? C.legalChoices(battle, 'p1', { gimmicks: false })[0] : null, d2 = need2 ? C.legalChoices(battle, 'p2', { gimmicks: false })[0] : null;
      C.step(battle, d1, d2);
    }
  }
  if (!battle.ended) return 'tie';
  return battle.winner === 'P1' ? 'p1' : battle.winner === 'P2' ? 'p2' : 'tie';
}

module.exports = { FEATURES, features, sideFeatures, bestDamage, makeLearnedEval, randomPolicy, maxDamagePolicy, makeSearchPolicy, playGame };
