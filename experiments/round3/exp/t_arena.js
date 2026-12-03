'use strict';
// Supplement experiment T3: in-process arena throughput, storage per game, determinism, and a paired baseline match.
const { fork } = require('child_process');
const os = require('os');
const A = require('../lib/arena');
const zlib = require('zlib');
const FORMAT = 'gen9randombattle', gen = A.calc.Generations.get(9);

function playRange(first, num, sizes) {
  const out = [];
  for (let g = first; g < first + num; g++) out.push(A.playGame(FORMAT, A.C.randTeam(FORMAT, 910000 + 2 * g), A.C.randTeam(FORMAT, 910001 + 2 * g), 920000 + g, A.maxDamage(gen, 0.2), A.maxDamage(gen, 0.2), { sizes }));
  return out;
}
if (process.argv[2] === 'worker') {
  const recs = playRange(+process.argv[3], +process.argv[4], true);
  process.send(recs.map(r => ({ seed: r.seed, logHash: r.logHash, winner: r.winner, turns: r.turns, decisions: r.choices.length, errors: r.errors.length, logGz: r.logGz, logRaw: r.logRaw,
    compactGz: zlib.gzipSync(JSON.stringify({ format: r.format, seed: r.seed, t1: r.t1, t2: r.t2, choices: r.choices })).length })));
  process.exit(0);
}
(async () => {
  const N = 600;
  // serial
  let t0 = Date.now(); const serial = playRange(0, N, true); const tSerial = (Date.now() - t0) / 1000;
  const dec = serial.reduce((p, r) => p + r.choices.length, 0);
  console.log(`== T3a: serial == ${N} games in ${tSerial.toFixed(1)} s = ${(N / tSerial).toFixed(1)} games/s, ${(dec / tSerial).toFixed(0)} decision points/s (scripted max-damage players with calculator calls; mean ${(dec / N).toFixed(1)} decision points and ${(serial.reduce((p, r) => p + r.turns, 0) / N).toFixed(1)} turns per game)`);
  // parallel processes
  const cores = os.cpus().length;
  for (const nw of [2]) {
    t0 = Date.now(); const per = Math.ceil(N / nw);
    const parts = await Promise.all(Array.from({ length: nw }, (_, i) => new Promise((res, rej) => { const c = fork(__filename, ['worker', String(i * per), String(Math.min(per, N - i * per))]); c.on('message', res); c.on('error', rej); })));
    const dt = (Date.now() - t0) / 1000; const flat = parts.flat();
    const same = flat.every(r => { const s = serial.find(x => x.seed === r.seed); return s && s.logHash === r.logHash && s.winner === r.winner; });
    console.log(`== T3b: ${nw} processes (machine has ${cores} cores) == ${dt.toFixed(1)} s = ${(N / dt).toFixed(1)} games/s, speed-up ${(tSerial / dt).toFixed(2)}x; every game identical to the serial run (log hash and winner): ${same}`);
    const mean = k => flat.reduce((p, r) => p + r[k], 0) / flat.length;
    console.log(`== T3c: storage per game == full omniscient log ${(mean('logRaw') / 1024).toFixed(1)} KB raw, ${(mean('logGz') / 1024).toFixed(2)} KB gzipped; compact record (format, seed, teams, choices) ${(mean('compactGz') / 1024).toFixed(2)} KB gzipped`);
    console.log(`   => 1 million games: ${(mean('logGz') * 1e6 / 1e9).toFixed(1)} GB as gzipped logs, ${(mean('compactGz') * 1e6 / 1e9).toFixed(2)} GB as compact records`);
    console.log(`   choice errors recorded: ${flat.reduce((p, r) => p + r.errors, 0)} in ${flat.reduce((p, r) => p + r.decisions, 0)} decision points; unfinished games: ${flat.filter(r => r.winner === 'unfinished').length}`);
  }
  // determinism of the compact record
  t0 = Date.now(); let ok = 0; const M = 200;
  for (let i = 0; i < M; i++) if (A.replay(serial[i]) === serial[i].logHash) ok++;
  console.log(`== T3d: replay from compact record == ${ok}/${M} games reproduce the identical log; ${(1000 * (Date.now() - t0) / 1000 / M).toFixed(1)} ms per game to regenerate`);
  // paired baseline ladder: heuristic vs max-damage
  let w = 0, both = 0, none = 0, errs = 0; const P = 200;
  for (let k = 0; k < P; k++) {
    const t1 = A.C.randTeam(FORMAT, 930000 + 2 * k), t2 = A.C.randTeam(FORMAT, 930001 + 2 * k);
    const r1 = A.playGame(FORMAT, t1, t2, 940000 + k, A.heuristic(gen, 0), A.maxDamage(gen, 0)), r2 = A.playGame(FORMAT, t1, t2, 940000 + k, A.maxDamage(gen, 0), A.heuristic(gen, 0));
    const s = (r1.winner === 'p1' ? 1 : 0) + (r2.winner === 'p2' ? 1 : 0); w += s; if (s === 2) both++; if (s === 0) none++; errs += r1.errors.length + r2.errors.length;
  }
  const n = 2 * P, p = w / n, z = 1.96, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  console.log(`== T3e: paired match, switch-aware heuristic vs max-damage == heuristic won ${w}/${n} (${(100 * p).toFixed(1)}%, Wilson 95% [${(100 * (c - h)).toFixed(1)}, ${(100 * (c + h)).toFixed(1)}]); pairs: heuristic both ${both}, max-damage both ${none}, split ${P - both - none}; choice errors ${errs}`);
})();
