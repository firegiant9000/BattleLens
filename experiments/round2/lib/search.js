'use strict';
// Minimal one-turn search primitives shared by experiments C, E and F.
const C = require('./common');
const { PRNG } = C;

// Leaf evaluation from p1's point of view, in [-1, 1].
function evalHP(battle) {
  if (battle.ended) return battle.winner === 'P1' ? 1 : battle.winner === 'P2' ? -1 : 0;
  const a = C.hpFrac(battle.p1), b = C.hpFrac(battle.p2);
  const na = C.alive(battle.p1) / battle.p1.pokemon.length, nb = C.alive(battle.p2) / battle.p2.pokemon.length;
  return 0.5 * (a - b) + 0.5 * (na - nb);
}

// Resolve any forced switches after a joint action so every leaf is at a move request (or ended).
function settle(battle, evalFn) {
  let guard = 0;
  while (!battle.ended && battle.requestState === 'switch' && guard++ < 6) {
    const pick = sid => {
      const cs = C.legalChoices(battle, sid);
      return cs.length ? cs[0] : null; // deterministic: first available teammate
    };
    C.step(battle, pick('p1'), pick('p2'));
  }
}

// One evaluation = restore from string + (optional reseed) + one joint action + settle + eval.
function evalPair(stateStr, a, b, seed, evalFn) {
  const battle = C.restore(stateStr);
  if (seed) battle.prng = new PRNG(seed);
  try { C.step(battle, a, b); settle(battle, evalFn); } catch (e) { return NaN; }
  return (evalFn || evalHP)(battle);
}

// Solve a zero-sum matrix game (row maximises) with regret matching. Returns row/col mixes and value.
function solveMatrix(M, iters = 2000) {
  const n = M.length, m = M[0].length;
  const rs = new Array(n).fill(0), cs = new Array(m).fill(0), ravg = new Array(n).fill(0), cavg = new Array(m).fill(0);
  const strat = (reg) => { const pos = reg.map(x => Math.max(x, 0)); const s = pos.reduce((p, q) => p + q, 0); return s > 0 ? pos.map(x => x / s) : reg.map(() => 1 / reg.length); };
  for (let t = 0; t < iters; t++) {
    const r = strat(rs), c = strat(cs);
    const ru = new Array(n).fill(0), cu = new Array(m).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { ru[i] += M[i][j] * c[j]; cu[j] -= M[i][j] * r[i]; }
    const rv = ru.reduce((p, q, i) => p + q * r[i], 0), cv = cu.reduce((p, q, j) => p + q * c[j], 0);
    for (let i = 0; i < n; i++) { rs[i] += ru[i] - rv; ravg[i] += r[i]; }
    for (let j = 0; j < m; j++) { cs[j] += cu[j] - cv; cavg[j] += c[j]; }
  }
  const row = ravg.map(x => x / iters), col = cavg.map(x => x / iters);
  let v = 0; for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) v += row[i] * col[j] * M[i][j];
  return { row, col, value: v };
}

module.exports = { evalHP, settle, evalPair, solveMatrix };
