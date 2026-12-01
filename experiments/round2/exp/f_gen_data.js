'use strict';
// Experiment F (step 1) — generate labelled positions for a small position evaluator.
// Games: Gen 9 Random Battle, seeded teams, both players use epsilon-greedy max-damage (eps given on CLI).
// One row per move-request: antisymmetric features from p1's view + final outcome for p1.
// usage: node exp/f_gen_data.js <firstGame> <numGames> <eps> <outfile>
const fs = require('fs');
const C = require('../lib/common');
const A = require('../lib/agents');
const [first, num, eps, out] = [parseInt(process.argv[2] || '0', 10), parseInt(process.argv[3] || '200', 10), parseFloat(process.argv[4] || '0.2'), process.argv[5] || 'data_f.csv'];
const pol = (b, s, r) => A.maxDamagePolicy(b, s, r, eps);
const rows = [];
let wins = { p1: 0, p2: 0, tie: 0 };
const t0 = Date.now();
for (let g = first; g < first + num; g++) {
  const t1 = C.randTeam('gen9randombattle', 200000 + 2 * g), t2 = C.randTeam('gen9randombattle', 200001 + 2 * g);
  const states = [];
  const w = A.playGame('gen9randombattle', t1, t2, 300000 + g, pol, pol, b => { states.push([b.turn, A.features(b)]); });
  wins[w]++;
  if (w === 'tie') continue;
  for (const [turn, f] of states) rows.push([g, turn, states.length, w === 'p1' ? 1 : 0, ...f.map(x => +x.toFixed(4))].join(','));
}
fs.writeFileSync(out, ['game,turn,n_states,p1_win,' + A.FEATURES.join(',')].concat(rows).join('\n') + '\n');
console.log(`games ${num} (from ${first}) eps=${eps}: p1 ${wins.p1} / p2 ${wins.p2} / tie ${wins.tie}; rows ${rows.length}; ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${out}`);
