'use strict';
// Experiment A — cross-format mechanics through one simulator interface.
// Question: can the SAME wrapper (makeBattle / legalChoices / step / clone) drive
// Gen 9 OU, National Dex, National Dex AG and Random Battle, and do format rules
// (legality, available gimmicks) actually differ where expected?
const C = require('../lib/common');
const T = require('../lib/teams');
const { Dex, Teams, TeamValidator } = C;

console.log('== A1: team legality differs by format (TeamValidator) ==');
const formats = ['gen9ou', 'gen9nationaldex', 'gen9nationaldexag', 'gen9nationaldexmonotype', 'gen9monotype'];
const teams = { OU_A: T.OU_A, OU_B: T.OU_B, ND_A: T.ND_A, ND_B: T.ND_B };
const table = {};
for (const f of formats) {
  const fmt = Dex.formats.get(f);
  if (!fmt.exists) { console.log(`  format ${f}: NOT PRESENT in this simulator build`); continue; }
  const v = new TeamValidator(f);
  table[f] = {};
  for (const [name, packed] of Object.entries(teams)) {
    const problems = v.validateTeam(Teams.unpack(packed));
    table[f][name] = problems ? `ILLEGAL (${problems.length}): ${problems[0]}` : 'legal';
  }
}
for (const f of Object.keys(table)) { console.log(' ', f); for (const n of Object.keys(table[f])) console.log('    ', n.padEnd(5), table[f][n]); }
C.assert(table.gen9ou.OU_A === 'legal' && table.gen9ou.OU_B === 'legal', 'OU teams legal in gen9ou');
C.assert(table.gen9ou.ND_A !== 'legal', 'NatDex team (Mega/Z) rejected by gen9ou');
C.assert(table.gen9nationaldexag.ND_A === 'legal' && table.gen9nationaldexag.ND_B === 'legal', 'NatDex teams legal in gen9nationaldexag');

console.log('\n== A2: gimmick availability reported by the request differs by format ==');
function gimmicks(format, a, b) {
  // Lead with each team member in turn (fresh battle each time) and read its move request.
  const out = {};
  for (const [sid, own, other] of [['p1', a, b], ['p2', b, a]]) {
    const flags = { mega: 0, z: 0, tera: 0, megaOrZHolderWithTera: 0 };
    const sets = Teams.unpack(own);
    for (let i = 0; i < sets.length; i++) {
      const order = [sets[i], ...sets.filter((_, j) => j !== i)];
      const battle = sid === 'p1' ? C.makeBattle(format, Teams.pack(order), other, [11, 22, 33, 44])
        : C.makeBattle(format, other, Teams.pack(order), [11, 22, 33, 44]);
      C.step(battle, 'default', 'default');
      const act = battle[sid].activeRequest.active[0];
      if (act.canMegaEvo) flags.mega++;
      if (act.canZMove) flags.z++;
      if (act.canTerastallize) flags.tera++;
      if ((act.canMegaEvo || act.canZMove) && act.canTerastallize) flags.megaOrZHolderWithTera++;
    }
    out[sid] = flags;
  }
  return out;
}
const g_ou = gimmicks('gen9ou', T.OU_A, T.OU_B);
const g_nd = gimmicks('gen9nationaldexag', T.ND_A, T.ND_B);
console.log('  gen9ou            ', JSON.stringify(g_ou));
console.log('  gen9nationaldexag ', JSON.stringify(g_nd));
C.assert(g_ou.p1.mega === 0 && g_ou.p1.z === 0 && g_ou.p1.tera > 0, 'gen9ou offers Tera only');
C.assert(g_nd.p1.mega === 1 && g_nd.p1.z === 1 && g_nd.p1.tera === 4, 'natdex AG: 1 Mega user, 1 Z user, 4 Tera-capable on team A');
C.assert(g_nd.p1.megaOrZHolderWithTera === 0 && g_nd.p2.megaOrZHolderWithTera === 0, 'simulator never offers Tera to a Mega-Stone or Z-Crystal holder (a format rule a hand-written engine could easily miss)');

console.log('\n== A3: one battle uses Mega, Z-Move and Tera (NatDex AG) ==');
{
  const b = C.makeBattle('gen9nationaldexag', T.ND_A, T.ND_B, [5, 6, 7, 8]);
  C.step(b, 'default', 'default');
  // T1: Charizard mega + Roost ; opp Ogerpon terastallizes with Swords Dance
  C.step(b, 'move 4 mega', 'move 3 terastallize');
  // T2: switch to Landorus-T ; opp sets up again
  C.step(b, 'switch 2', 'move 3');
  // T3: Landorus Z-move (Supersonic Skystrike via Fly) ; opp sets up again (does not attack)
  const choices = C.legalChoices(b, 'p1');
  const z = choices.find(c => c.endsWith('zmove'));
  C.assert(!!z, 'Z-Move is offered as a legal choice: ' + z);
  C.step(b, z, 'move 3');
  const log = b.log.join('\n');
  C.assert(/\|-mega\|p1a: Charizard/.test(log), 'log shows Mega Evolution');
  C.assert(/\|-terastallize\|p2a: Ogerpon/.test(log), 'log shows Terastallization');
  C.assert(/\|-zpower\|p1a: Landorus/.test(log), 'log shows Z-Power');
  const after = C.legalChoices(b, 'p1');
  C.assert(!after.some(c => c.endsWith('zmove')), 'Z-Move no longer offered after use');
  // Mega already used: switch Dragonite in and confirm no further mega flags anywhere
  C.assert(!after.some(c => c.endsWith('mega')), 'no Mega option remains for side that already Mega Evolved');
}

console.log('\n== A4: random full games complete in every format through the same wrapper ==');
function playout(format, a, b, seedN, maxTurns = 300) {
  const battle = C.makeBattle(format, a, b, C.seed4(seedN));
  const rnd = C.mulberry32(seedN * 31 + 7);
  let decisions = 0;
  while (!battle.ended && battle.turn < maxTurns) {
    const c1 = C.legalChoices(battle, 'p1'), c2 = C.legalChoices(battle, 'p2');
    if (!c1.length && !c2.length) throw new Error('no requests but battle not ended');
    C.step(battle, c1.length ? c1[Math.floor(rnd() * c1.length)] : null, c2.length ? c2[Math.floor(rnd() * c2.length)] : null);
    decisions++;
  }
  return { ended: battle.ended, turns: battle.turn, decisions, winner: battle.winner };
}
const N = 40;
const cases = [
  ['gen9ou', () => [T.OU_A, T.OU_B]],
  ['gen9nationaldex', () => [T.ND_A, T.ND_B]],
  ['gen9nationaldexag', () => [T.ND_A, T.ND_B]],
  ['gen9randombattle', i => [C.randTeam('gen9randombattle', 2 * i + 1), C.randTeam('gen9randombattle', 2 * i + 2)]],
];
for (const [f, mk] of cases) {
  if (!Dex.formats.get(f).exists) { console.log(`  ${f}: not present`); continue; }
  let ended = 0, turns = 0, errs = 0; const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    try { const [a, b] = mk(i); const r = playout(f, a, b, 1000 + i); if (r.ended) ended++; turns += r.turns; }
    catch (e) { errs++; if (errs === 1) console.log('   first error:', e.message); }
  }
  const dt = (Date.now() - t0) / 1000;
  console.log(`  ${f.padEnd(20)} ${ended}/${N} finished, avg turns ${(turns / N).toFixed(1)}, errors ${errs}, ${(N / dt).toFixed(1)} playouts/s`);
  C.assert(ended === N && errs === 0, `${f}: all random playouts completed without illegal-choice errors`);
}
