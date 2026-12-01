'use strict';
// usage: node exp/t_gen_data.js <format> <policy: maxdmg|heuristic> <eps> <firstGame> <numGames> <outfile>
const fs = require('fs');
const A = require('../lib/arena');
const [format, pol, eps, first, num, out] = [process.argv[2], process.argv[3], parseFloat(process.argv[4]), +process.argv[5], +process.argv[6], process.argv[7]];
const gen = A.calc.Generations.get(A.genOf(format));
const mk = () => (pol === 'heuristic' ? A.heuristic(gen, eps) : A.maxDamage(gen, eps));
const rows = []; const w = { p1: 0, p2: 0, tie: 0, unfinished: 0 }; let errs = 0, megas = 0, zs = 0; const t0 = Date.now();
for (let g = first; g < first + num; g++) {
  const t1 = A.C.randTeam(format, 200000 + 2 * g), t2 = A.C.randTeam(format, 200001 + 2 * g);
  const states = [];
  const rec = A.playGame(format, t1, t2, 300000 + g, mk(), mk(), { onState: b => states.push([b.turn, A.features(gen, b)]) });
  w[rec.winner]++; errs += rec.errors.length;
  for (const [a, b] of rec.choices) for (const c of [a, b]) { if (c && c.endsWith(' mega')) megas++; if (c && c.endsWith(' zmove')) zs++; }
  if (rec.winner !== 'p1' && rec.winner !== 'p2') continue;
  for (const [turn, f] of states) rows.push([g, turn, states.length, rec.winner === 'p1' ? 1 : 0, ...f.map(x => +x.toFixed(4))].join(','));
}
fs.writeFileSync(out, ['game,turn,n_states,p1_win,' + A.FEATURES.join(',')].concat(rows).join('\n') + '\n');
console.log(`${format} ${pol} eps=${eps}: ${num} games, p1 ${w.p1} / p2 ${w.p2} / tie ${w.tie} / unfinished ${w.unfinished}; rows ${rows.length}; choice errors ${errs}; mega uses ${megas}, z-move uses ${zs}; ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${out}`);
