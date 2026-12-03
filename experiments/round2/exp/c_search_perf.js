'use strict';
// Experiment C — search performance on a realistic 6v6 position, and an anytime design that respects a deadline.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const os = require('os');
const C = require('../lib/common');
const S = require('../lib/search');
const T = require('../lib/teams');

if (!isMainThread) {
  // worker: evaluate a list of jobs [worldIdx, a, b, seedIdx]
  const { worlds, jobs, seeds } = workerData; // eslint-disable-line
  const out = new Float64Array(jobs.length);
  for (let k = 0; k < jobs.length; k++) { const [w, a, b, s] = jobs[k]; out[k] = S.evalPair(worlds[w], a, b, seeds[s]); }
  parentPort.postMessage(out);
  return;
}

function buildPositions(k) {
  // Mid-game Gen 9 OU positions reached by seeded random play. Keep only positions where BOTH players
  // have at least 3 usable moves and at least 3 switch targets (so the decision is not trivial).
  const out = [];
  for (let g = 0; out.length < k && g < 200; g++) {
    const b = C.makeBattle('gen9ou', g % 2 ? T.OU_A : T.OU_B, g % 2 ? T.OU_B : T.OU_A, C.seed4(4100 + g));
    const rnd = C.mulberry32(77 + g);
    const stop = 5 + Math.floor(rnd() * 12);
    for (let d = 0; d < stop && !b.ended; d++) {
      const c1 = C.legalChoices(b, 'p1', { gimmicks: false }), c2 = C.legalChoices(b, 'p2', { gimmicks: false });
      C.step(b, c1.length ? c1[Math.floor(rnd() * c1.length)] : null, c2.length ? c2[Math.floor(rnd() * c2.length)] : null);
    }
    if (b.ended || b.requestState !== 'move') continue;
    const ok = sid => { const c = C.legalChoices(b, sid, { gimmicks: false }); return c.filter(x => x.startsWith('move')).length >= 3 && c.filter(x => x.startsWith('switch')).length >= 3; };
    if (ok('p1') && ok('p2')) out.push(b);
  }
  return out;
}
// "Worlds": the same public position with different hidden opponent details.
// Built by patching item + Speed/bulk EVs of opposing Pokémon on a clone (a stand-in for set hypotheses).
function makeWorlds(base, n) {
  const items = ['leftovers', 'choicescarf', 'choiceband', 'heavydutyboots', 'assaultvest', 'lifeorb', 'rockyhelmet', 'focussash'];
  const worlds = [C.snapshot(base)];
  for (let w = 1; w < n; w++) {
    const c = C.clone(base);
    const mon = c.p2.active[0];
    mon.setItem(items[w % items.length]);
    for (const p of c.p2.pokemon) {
      const evs = p.set.evs; const shift = (w * 37) % 3;
      if (shift === 1) { evs.spe = 252; evs.hp = 4; } else if (shift === 2) { evs.spe = 0; evs.hp = 252; evs.def = 252; }
      const st = c.spreadModify(p.species.baseStats, p.set);
      const hpPct = p.hp / p.maxhp;
      for (const k of ['atk', 'def', 'spa', 'spd', 'spe']) { p.storedStats[k] = st[k]; p.baseStoredStats[k] = st[k]; }
      if (!p.fainted) { p.maxhp = st.hp; p.baseMaxhp = st.hp; p.hp = Math.max(1, Math.round(hpPct * st.hp)); }
    }
    worlds.push(C.snapshot(c));
  }
  return worlds;
}
const mean = a => a.reduce((p, q) => p + q, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((p, q) => p + (q - m) * (q - m), 0) / Math.max(1, a.length - 1)); };

(async () => {
  const positions = buildPositions(6);
  const base = positions[0];
  console.log(`position: gen9ou turn ${base.turn}; p1 active ${base.p1.active[0].name} (${base.p1.active[0].hp}/${base.p1.active[0].maxhp}), p2 active ${base.p2.active[0].name} (${base.p2.active[0].hp}/${base.p2.active[0].maxhp}); alive ${C.alive(base.p1)}v${C.alive(base.p2)}`);
  const A_full = C.legalChoices(base, 'p1'), B_full = C.legalChoices(base, 'p2');
  const A = C.legalChoices(base, 'p1', { gimmicks: false }), B = C.legalChoices(base, 'p2', { gimmicks: false });
  console.log(`== C1: action counts == with Tera variants: ${A_full.length} x ${B_full.length} = ${A_full.length * B_full.length} joint actions; without: ${A.length} x ${B.length} = ${A.length * B.length}`);

  const W = 8, NS = 20;
  const worlds = makeWorlds(base, W);
  const seeds = []; for (let s = 0; s < NS; s++) seeds.push(C.seed4(90000 + s * 13));

  // ---- C2 serial throughput
  let t0 = Date.now(), n = 0;
  while (Date.now() - t0 < 4000) { for (const a of A) { S.evalPair(worlds[n % W], a, B[n % B.length], seeds[n % NS]); n++; } }
  const serialRate = n / ((Date.now() - t0) / 1000);
  console.log(`== C2: serial throughput == ${serialRate.toFixed(0)} evaluations/s (restore + reseed + one joint action + settle + eval), ${(1000 / serialRate).toFixed(2)} ms each`);

  // ---- C3 brute force: W x NS x |A| x |B| (no Tera variants) — the budget the first report proposed
  const jobs = [];
  for (let w = 0; w < W; w++) for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) for (let s = 0; s < NS; s++) jobs.push([w, A[i], B[j], s]);
  t0 = Date.now();
  const ref = new Float64Array(jobs.length);
  for (let k = 0; k < jobs.length; k++) { const [w, a, b, s] = jobs[k]; ref[k] = S.evalPair(worlds[w], a, b, seeds[s]); }
  const tSerial = (Date.now() - t0) / 1000;
  console.log(`== C3: brute force == ${W} worlds x ${NS} seeds x ${A.length} x ${B.length} = ${jobs.length} evaluations: ${tSerial.toFixed(1)} s serial (${(jobs.length / tSerial).toFixed(0)}/s)`);
  const fullJoint = W * NS * A_full.length * B_full.length;
  console.log(`   with Tera variants it would be ${fullJoint} evaluations ≈ ${(fullJoint / (jobs.length / tSerial)).toFixed(0)} s serial at the same rate`);

  // ---- C4 parallel
  const cores = os.cpus().length;
  for (const nw of [...new Set([1, 2, cores])].filter(x => x <= Math.max(2, cores))) {
    t0 = Date.now();
    const chunks = Array.from({ length: nw }, () => []);
    jobs.forEach((j, k) => chunks[k % nw].push(j));
    await Promise.all(chunks.map(ch => new Promise((res, rej) => { const w = new Worker(__filename, { workerData: { worlds, jobs: ch, seeds } }); w.on('message', res); w.on('error', rej); })));
    const dt = (Date.now() - t0) / 1000;
    console.log(`== C4: worker_threads x${nw} (machine has ${cores} logical cores) == ${dt.toFixed(1)} s incl. worker start-up, ${(jobs.length / dt).toFixed(0)}/s, speed-up ${(tSerial / dt).toFixed(2)}x`);
  }

  // ---- per-position analysis (reference by brute force, then anytime search against it)
  const agg = { crnSame: [], crnDiff: [], budgets: {} };
  for (let pi = 0; pi < positions.length; pi++) {
    const pos = positions[pi];
    const res = await analyse(pos, pi);
    agg.crnSame.push(res.crn[0]); agg.crnDiff.push(res.crn[1]);
    for (const [b, v] of Object.entries(res.any)) { agg.budgets[b] = agg.budgets[b] || { agree: 0, top2: 0, regret: 0, n: 0, evals: 0, spread: 0 }; const t = agg.budgets[b]; t.agree += v.agree; t.top2 += v.top2; t.regret += v.regret; t.n += v.n; t.evals += v.evals; t.spread += res.spread * v.n; }
  }
  console.log('== C5 (all positions): common random numbers == mean sd of paired difference between the two best actions: same seed ' + mean(agg.crnSame).toFixed(4) + ' vs different seeds ' + mean(agg.crnDiff).toFixed(4) + ' -> variance ratio ' + Math.pow(mean(agg.crnDiff) / mean(agg.crnSame), 2).toFixed(2) + 'x');
  console.log('== C6 (all positions): anytime search under a hard deadline, one core ==');
  console.log('   pruning rule @budget       mean evals   picked reference-best   picked a reference top-2   mean regret   (mean best-minus-worst spread)');
  for (const [b, t] of Object.entries(agg.budgets)) console.log(`   ${String(b).padEnd(22)}ms ${String(Math.round(t.evals / t.n)).padStart(9)} ${(t.agree + '/' + t.n).padStart(18)} ${(t.top2 + '/' + t.n).padStart(22)} ${(t.regret / t.n).toFixed(4).padStart(18)}     ${(t.spread / t.n).toFixed(3)}`);
})();

async function analyse(base, pi) {
  const W = 8, NS = 20;
  const A = C.legalChoices(base, 'p1', { gimmicks: false }), B = C.legalChoices(base, 'p2', { gimmicks: false });
  const worlds = makeWorlds(base, W);
  const seeds = []; for (let s = 0; s < NS; s++) seeds.push(C.seed4(90000 + s * 13));
  const jobs = [];
  for (let w = 0; w < W; w++) for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) for (let s = 0; s < NS; s++) jobs.push([w, A[i], B[j], s]);
  const t0 = Date.now();
  const ref = new Float64Array(jobs.length);
  for (let k = 0; k < jobs.length; k++) { const [w, a, b, s] = jobs[k]; ref[k] = S.evalPair(worlds[w], a, b, seeds[s]); }
  console.log(`\n-- position ${pi + 1}: turn ${base.turn}, ${base.p1.active[0].name} (${Math.round(100 * base.p1.active[0].hp / base.p1.active[0].maxhp)}%) vs ${base.p2.active[0].name} (${Math.round(100 * base.p2.active[0].hp / base.p2.active[0].maxhp)}%), alive ${C.alive(base.p1)}v${C.alive(base.p2)}; ${A.length}x${B.length} joint actions; reference ${jobs.length} evals in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const idx = (w, i, j, s) => ((w * A.length + i) * B.length + j) * NS + s;
  const M = A.map((_, i) => B.map((_, j) => { let t = 0, c = 0; for (let w = 0; w < W; w++) for (let s = 0; s < NS; s++) { const v = ref[idx(w, i, j, s)]; if (!Number.isNaN(v)) { t += v; c++; } } return t / c; }));
  const sol = S.solveMatrix(M);
  const rowVsNash = A.map((_, i) => B.reduce((p, _, j) => p + M[i][j] * sol.col[j], 0));
  const rowWorst = A.map((_, i) => Math.min(...M[i]));
  const rowUniform = A.map((_, i) => mean(M[i]));
  const lab = c => { if (c.startsWith('move')) { const k = +c.split(' ')[1] - 1; return base.p1.active[0].moveSlots[k].move; } const k = +c.split(' ')[1] - 1; return 'switch ' + base.p1.pokemon[k].name; };
    console.log('   action                     vs equilibrium opp   worst case   vs uniform-random opp   equilibrium weight');
  A.forEach((a, i) => console.log(`   ${lab(a).padEnd(26)} ${rowVsNash[i].toFixed(3).padStart(10)} ${rowWorst[i].toFixed(3).padStart(16)} ${rowUniform[i].toFixed(3).padStart(16)} ${(sol.row[i] * 100).toFixed(0).padStart(16)}%`));
  const best = arr => arr.indexOf(Math.max(...arr));
  console.log(`   best by equilibrium: ${lab(A[best(rowVsNash)])} | best by worst case: ${lab(A[best(rowWorst)])} | best vs uniform: ${lab(A[best(rowUniform)])} | game value ${sol.value.toFixed(3)}`);

  // ---- C5 common random numbers: does reseeding every clone with the same seed reduce noise in action comparisons?
  {
    const order = rowUniform.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]);
    const i1 = order[0][1], i2 = order[1][1];
    const dCRN = [], dIND = [];
    for (let w = 0; w < W; w++) for (let j = 0; j < B.length; j++) for (let s = 0; s < NS; s++) {
      const x = ref[idx(w, i1, j, s)], y = ref[idx(w, i2, j, s)], y2 = ref[idx(w, i2, j, (s + 7) % NS)];
      if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(y2)) continue;
      dCRN.push(x - y); dIND.push(x - y2);
    }
    var crn = [sd(dCRN), sd(dIND)];
  }

  // ---- C6 anytime successive-halving under a hard deadline
  function anytime(budgetMs, runSeed, PRUNE) {
    const start = Date.now(); const rnd = C.mulberry32(runSeed);
    const sum = A.map(() => B.map(() => 0)), cnt = A.map(() => B.map(() => 0)), sq = A.map(() => B.map(() => 0));
    let aliveA = A.map((_, i) => i), evals = 0, round = 0, done = false;
    const stages = [];
    while (!done) {
      // one "sweep" = every surviving own action x every opp action, on one (world, seed) drawn at random (shared across the sweep = CRN)
      const w = Math.floor(rnd() * W), s = Math.floor(rnd() * NS);
      for (const i of aliveA) { for (let j = 0; j < B.length; j++) {
        if (Date.now() - start >= budgetMs) { done = true; break; }
        const v = S.evalPair(worlds[w], A[i], B[j], seeds[s]); evals++;
        if (!Number.isNaN(v)) { sum[i][j] += v; sq[i][j] += v * v; cnt[i][j]++; }
      } if (done) break; }
      round++;
      // After every 4 sweeps, drop own actions that are clearly worse UNDER THE SAME OBJECTIVE used for the final
      // choice (value against the opponent's current equilibrium mix), and only when the gap exceeds 2 standard errors.
      if (!done && round % 4 === 0 && aliveA.length > 3 && PRUNE !== 'none') {
        const Mh = aliveA.map(i => B.map((_, j) => cnt[i][j] ? sum[i][j] / cnt[i][j] : 0));
        let sc;
        if (PRUNE === 'uniform') { // the flawed first version, kept for comparison: prune by mean against a uniform opponent
          sc = aliveA.map((i, r) => [mean(Mh[r]), i, 0]).sort((x, y) => y[0] - x[0]);
          aliveA = sc.slice(0, Math.max(3, Math.ceil(sc.length * 0.6))).map(x => x[1]);
        } else {
          const so = S.solveMatrix(Mh, 300);
          sc = aliveA.map((i, r) => { let v = 0, se2 = 0; for (let j = 0; j < B.length; j++) { v += Mh[r][j] * so.col[j]; const n = Math.max(1, cnt[i][j]); const m2 = sq[i][j] / n - Mh[r][j] * Mh[r][j]; se2 += so.col[j] * so.col[j] * Math.max(m2, 1e-4) / n; } return [v, i, Math.sqrt(se2)]; });
          const bestRow = sc.reduce((p, q) => (q[0] > p[0] ? q : p));
          const keep = sc.filter(x => x[0] + 2 * x[2] >= bestRow[0] - 2 * bestRow[2]).map(x => x[1]);
          if (keep.length >= 2) aliveA = keep;
        }
        stages.push(`${Date.now() - start}ms:${aliveA.length}`);
      }
    }
    const Mhat = A.map((_, i) => B.map((_, j) => cnt[i][j] ? sum[i][j] / cnt[i][j] : -1));
    const sub = aliveA.map(i => Mhat[i]);
    const solh = S.solveMatrix(sub, 800);
    const vsNash = aliveA.map((i, r) => B.reduce((p, _, j) => p + sub[r][j] * solh.col[j], 0));
    const pick = aliveA[vsNash.indexOf(Math.max(...vsNash))];
    return { pick, evals, survivors: aliveA.length, minSamples: Math.min(...aliveA.map(i => Math.min(...cnt[i]))) };
  }
  const refBest = best(rowVsNash);
  const sorted = rowVsNash.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]);
  const top2 = new Set([sorted[0][1], sorted[1][1]]);
  const any = {};
  for (const mode of ['none', 'uniform', 'equilibrium+CI']) for (const budget of [250, 1000, 3000]) {
    const R = 6; const t = { agree: 0, top2: 0, regret: 0, n: R, evals: 0 };
    for (let r = 0; r < R; r++) { const o = anytime(budget, 1234 + r * 17 + budget + pi * 1000, mode); if (o.pick === refBest) t.agree++; if (top2.has(o.pick)) t.top2++; t.regret += rowVsNash[refBest] - rowVsNash[o.pick]; t.evals += o.evals; }
    any[mode + ' @' + budget] = t;
  }
  return { crn, any, spread: sorted[0][0] - sorted[sorted.length - 1][0] };
}
