'use strict';
// Experiment B6 — can a second simulator instance FOLLOW a real battle it did not generate?
// "Truth" is a battle played with seed A. A "follower" starts from the same teams with a different seed and is
// given only (a) both players' choices and (b) the truth's log for each step. For every step it re-rolls its own
// RNG until its simulated log has the same event structure (same lines, numbers masked), then copies HP from the
// truth log's perspective (here: exact HP). This is per-step rejection sampling: no simulator internals are patched
// except HP. Hidden random durations (sleep, confusion) are NOT copied, so some later steps can become unmatchable.
const C = require('../lib/common');
const A = require('../lib/agents');
const T = require('../lib/teams');
const { PRNG } = C;
const mask = l => l.replace(/\d+\/\d+/g, 'H').replace(/\|\d+ fnt/g, '|F').replace(/\[of\] /g, '');
const structure = lines => lines.filter(l => !l.startsWith('|t:|') && !l.startsWith('|split|') && l !== '|').map(mask).join('\n');

function follow(format, t1, t2, g, maxTries) {
  const truth = C.makeBattle(format, t1, t2, C.seed4(81000 + g));
  // Gender is rolled by the battle's own RNG when a set does not specify it, and it is visible in the log
  // (team preview / switch-in). A follower therefore has to be created with the OBSERVED genders.
  const withGender = (packed, side) => C.Teams.pack(C.Teams.unpack(packed).map((set, i) => ({ ...set, gender: side.pokemon[i].gender || set.gender })));
  let fol = C.makeBattle(format, withGender(t1, truth.p1), withGender(t2, truth.p2), C.seed4(99000 + g * 3));
  if (truth.requestState === 'teampreview') { C.step(truth, 'default', 'default'); C.step(fol, 'default', 'default'); }
  const r1 = C.mulberry32(g * 13 + 5), r2 = C.mulberry32(g * 17 + 9);
  const pol = (b, s, r) => A.maxDamagePolicy(b, s, r, 0.25);
  const res = { steps: 0, matched: 0, tries: [], lost: false, legalMismatch: 0, firstFail: null };
  // A real follower sees the lead/first-turn log too; align turn-0 state structurally (leads are deterministic here).
  while (!truth.ended && truth.turn < 150) {
    const n1 = C.legalChoices(truth, 'p1').length > 0, n2 = C.legalChoices(truth, 'p2').length > 0;
    let c1 = n1 ? pol(truth, 'p1', r1) : null, c2 = n2 ? pol(truth, 'p2', r2) : null;
    const before = truth.log.length;
    try { C.step(truth, c1, c2); } catch (e) { truth.undoChoice('p1'); truth.undoChoice('p2'); c1 = n1 ? C.legalChoices(truth, 'p1', { gimmicks: false })[0] : null; c2 = n2 ? C.legalChoices(truth, 'p2', { gimmicks: false })[0] : null; C.step(truth, c1, c2); }
    const want = structure(truth.log.slice(before));
    res.steps++;
    // legal action sets must agree before we apply the choice
    const str = C.snapshot(fol);
    let ok = false, k = 0, cand = null;
    for (; k < maxTries; k++) {
      cand = C.restore(str); cand.prng = new PRNG(C.seed4(555000 + g * 1000 + res.steps * 97 + k));
      const b0 = cand.log.length;
      try { C.step(cand, c1, c2); } catch (e) { res.legalMismatch++; break; }
      if (structure(cand.log.slice(b0)) === want) { ok = true; break; }
    }
    if (!ok) { res.lost = true; res.firstFail = `step ${res.steps} turn ${truth.turn}`; break; }
    res.matched++; res.tries.push(k + 1);
    // copy observable outcome: HP of every Pokémon (damage rolls differ between seeds)
    for (const sid of ['p1', 'p2']) truth[sid].pokemon.forEach((tp, i) => { const fp = cand[sid].pokemon.find(x => x.set.species === tp.set.species); if (fp && !fp.fainted && !tp.fainted) fp.hp = tp.hp; });
    fol = cand;
  }
  // end check: do the two battles now agree on every visible quantity?
  if (!res.lost) {
    const vis = b => JSON.stringify(['p1', 'p2'].map(s => b[s].pokemon.map(p => [p.set.species, p.hp, p.status, p.fainted, p.boosts, p.item, p.moveSlots.map(m => m.pp), Object.keys(p.volatiles).sort()])).concat([b.field.weather, b.turn, b.ended, b.winner]));
    res.endAgree = vis(truth) === vis(fol);
  }
  return res;
}
function run(format, mk, games, label) {
  let full = 0, steps = 0, matched = 0, tries = [], endAgree = 0, legal = 0; const fails = [];
  for (let g = 0; g < games; g++) {
    const [a, b] = mk(g); const r = follow(format, a, b, g, 400);
    steps += r.steps; matched += r.matched; tries.push(...r.tries); legal += r.legalMismatch;
    if (!r.lost) { full++; if (r.endAgree) endAgree++; } else fails.push(r.firstFail);
  }
  tries.sort((x, y) => x - y);
  const q = p => tries[Math.min(tries.length - 1, Math.floor(p * tries.length))];
  console.log(`  ${label}: followed ${full}/${games} games to the end (${matched}/${steps} steps matched); of those, final visible state identical in ${endAgree}/${full}`);
  console.log(`     RNG re-rolls needed per step: median ${q(0.5)}, 90th pct ${q(0.9)}, 99th pct ${q(0.99)}, max ${tries[tries.length - 1]}; mean ${(tries.reduce((p, q2) => p + q2, 0) / tries.length).toFixed(1)}; steps where the choice was illegal in the follower: ${legal}`);
  if (fails.length) console.log(`     games lost at: ${fails.slice(0, 6).join('; ')}`);
}
console.log('== B6: following a real battle by per-step rejection sampling (teams known, RNG unknown) ==');
run('gen9randombattle', g => [C.randTeam('gen9randombattle', 30000 + 2 * g), C.randTeam('gen9randombattle', 30001 + 2 * g)], 60, 'gen9randombattle (60 games)');
run('gen9ou', () => [T.OU_A, T.OU_B], 20, 'gen9ou (20 games)');
run('gen9nationaldexag', () => [T.ND_A, T.ND_B], 20, 'gen9nationaldexag (20 games)');
