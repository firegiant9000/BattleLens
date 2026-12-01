'use strict';
// Experiment E — head-to-head matches between simple policies in Gen 9 Random Battle.
// Paired design: every (team pair, battle seed) is played twice with the agents swapping sides.
// usage: node exp/e_matches.js <agentA> <agentB> <firstPair> <numPairs> <outfile>
//   agents: random | maxdmg | search_hp | search_lr | search_hp_om | search_lr_om
const fs = require('fs');
const C = require('../lib/common');
const A = require('../lib/agents');
const S = require('../lib/search');
const model = fs.existsSync(__dirname + '/../model_f_logistic.json') ? JSON.parse(fs.readFileSync(__dirname + '/../model_f_logistic.json')) : null;
const mk = name => ({
  random: A.randomPolicy,
  maxdmg: (b, s, r) => A.maxDamagePolicy(b, s, r, 0),
  search_hp: A.makeSearchPolicy(S.evalHP, 1),
  search_lr: model ? A.makeSearchPolicy(A.makeLearnedEval(model.weights_all), 1) : null,
  // same searches, but the opponent's reply is predicted with a max-damage model instead of solved as a matrix game
  search_hp_om: A.makeSearchPolicy(S.evalHP, 3, (b, s, r) => A.maxDamagePolicy(b, s, r, 0)),
  search_lr_om: model ? A.makeSearchPolicy(A.makeLearnedEval(model.weights_all), 3, (b, s, r) => A.maxDamagePolicy(b, s, r, 0)) : null,
}[name]);
const [an, bn, first, num, out] = [process.argv[2], process.argv[3], +process.argv[4], +process.argv[5], process.argv[6]];
const stat = { decisions: 0, switches: 0 };
const counted = pol => (b, s, r) => { const c = pol(b, s, r); if (b.requestState === 'move' && c) { stat.decisions++; if (c.startsWith('switch')) stat.switches++; } return c; };
const pa = counted(mk(an)), pb = mk(bn);
const lines = ['pair,a_as_p1_result,a_as_p2_result,ms'];
let aw = 0, n = 0, sweepA = 0, sweepB = 0, split = 0;
for (let k = first; k < first + num; k++) {
  const t1 = C.randTeam('gen9randombattle', 700000 + 2 * k), t2 = C.randTeam('gen9randombattle', 700001 + 2 * k);
  const t0 = Date.now();
  const r1 = A.playGame('gen9randombattle', t1, t2, 800000 + k, pa, pb);      // A is p1
  const r2 = A.playGame('gen9randombattle', t1, t2, 800000 + k, pb, pa);      // A is p2 (same teams, same seed)
  const w1 = r1 === 'p1' ? 1 : r1 === 'tie' ? 0.5 : 0, w2 = r2 === 'p2' ? 1 : r2 === 'tie' ? 0.5 : 0;
  aw += w1 + w2; n += 2;
  if (w1 + w2 === 2) sweepA++; else if (w1 + w2 === 0) sweepB++; else split++;
  lines.push(`${k},${w1},${w2},${Date.now() - t0}`);
  if ((k - first) % 10 === 9) fs.writeFileSync(out, lines.join('\n') + '\n');
}
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`${an} chose a voluntary switch on ${stat.switches}/${stat.decisions} move decisions (${(100 * stat.switches / stat.decisions).toFixed(1)}%)`);
console.log(`${an} vs ${bn}: ${an} won ${aw}/${n} (${(100 * aw / n).toFixed(1)}%); pairs: ${an} won both ${sweepA}, ${bn} won both ${sweepB}, split ${split}`);
