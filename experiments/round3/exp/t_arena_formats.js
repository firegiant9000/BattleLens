'use strict';
// Supplement check T4 (added with the final amendments): does the round-3 arena sketch stay deterministic and replayable
// outside Gen 9 Random Battle, and how often does its damage helper swallow a calculator exception?
const A = require('../lib/arena');
const T = require((process.env.BATTLELENS_R2 || '/home/claude/battlelens-r2') + '/lib/teams');
const calc = A.calc;
const cnt = { calls: 0, throws: 0, ctorThrows: 0, msgs: {} };
const origCalc = calc.calculate;
calc.calculate = function (...a) { cnt.calls++; try { return origCalc.apply(this, a); } catch (e) { cnt.throws++; const k = String(e.message).slice(0, 60); cnt.msgs[k] = (cnt.msgs[k] || 0) + 1; throw e; } };
const OrigPokemon = calc.Pokemon;
calc.Pokemon = function (...a) { try { return new OrigPokemon(...a); } catch (e) { cnt.ctorThrows++; const k = 'Pokemon(): ' + String(e.message).slice(0, 50); cnt.msgs[k] = (cnt.msgs[k] || 0) + 1; throw e; } };
const cases = [
  ['gen9randombattle', g => [A.C.randTeam('gen9randombattle', 960000 + 2 * g), A.C.randTeam('gen9randombattle', 960001 + 2 * g)]],
  ['gen7randombattle', g => [A.C.randTeam('gen7randombattle', 960000 + 2 * g), A.C.randTeam('gen7randombattle', 960001 + 2 * g)]],
  ['gen9ou', g => (g % 2 ? [T.OU_A, T.OU_B] : [T.OU_B, T.OU_A])],
  ['gen9nationaldexag', g => (g % 2 ? [T.ND_A, T.ND_B] : [T.ND_B, T.ND_A])],
];
const N = 100;
for (const [format, mk] of cases) {
  Object.assign(cnt, { calls: 0, throws: 0, ctorThrows: 0, msgs: {} });
  const gen = calc.Generations.get(A.genOf(format));
  const play = g => { const [t1, t2] = mk(g); return A.playGame(format, t1, t2, 970000 + g, A.maxDamage(gen, 0.2), A.maxDamage(gen, 0.2)); };
  const first = []; for (let g = 0; g < N; g++) first.push(play(g));
  let same = 0, replayed = 0, errs = 0, unfinished = 0, mega = 0, z = 0;
  for (let g = 0; g < N; g++) {
    const again = play(g); if (again.logHash === first[g].logHash && again.winner === first[g].winner) same++;
    if (A.replay(first[g]) === first[g].logHash) replayed++;
    errs += first[g].errors.length; if (first[g].winner === 'unfinished') unfinished++;
    for (const [a, b] of first[g].choices) for (const c of [a, b]) { if (c && c.endsWith(' mega')) mega++; if (c && c.endsWith(' zmove')) z++; }
  }
  console.log(`${format.padEnd(18)} ${N} games: re-run identical ${same}/${N}; replay from compact record ${replayed}/${N}; recorded choice errors ${errs}; unfinished ${unfinished}; mega ${mega}, z-move ${z}`);
  console.log(`   calculator: ${cnt.calls} calculate() calls, ${cnt.throws} threw and were scored as zero damage by the helper; ${cnt.ctorThrows} Pokemon() constructions threw`);
  for (const [m, c] of Object.entries(cnt.msgs).slice(0, 4)) console.log(`      ${c}x ${m}`);
}
