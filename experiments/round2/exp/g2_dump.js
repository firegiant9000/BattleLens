'use strict';
// Experiment G2 (step 1) — dump turn-1 positions + calculator max rolls + simulator-observed damage for comparison with poke-engine.
const fs = require('fs');
const C = require('../lib/common');
const CB = require('../lib/calcbridge');
const T = require('../lib/teams');
const { Teams, PRNG } = C;
const out = [];
function monJson(p) {
  const types = p.getTypes().map(t => t.toLowerCase());
  return { id: p.species.id, level: p.level, types: [types[0], types[1] || 'typeless'], hp: p.hp, maxhp: p.maxhp, ability: p.ability, item: p.item || 'none',
    nature: (p.set.nature || 'serious').toLowerCase(), evs: ['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map(k => p.set.evs[k]),
    stats: p.storedStats, status: p.status || 'none', moves: p.moveSlots.map(m => ({ id: m.id, pp: m.pp })), tera: (p.teraType || 'typeless').toLowerCase(),
    weightkg: p.weighthg / 10 };
}
function dumpCase(format, t1, t2, label) {
  const base = C.makeBattle(format, t1, t2, [1, 2, 3, 4]);
  if (base.requestState === 'teampreview') C.step(base, 'default', 'default');
  const att = base.p1.active[0], def = base.p2.active[0];
  const str = C.snapshot(base);
  const opp = C.legalChoices(base, 'p2', { gimmicks: false })[0];
  const oppMoveId = def.moveSlots[0].id;
  const moves = [];
  att.moveSlots.forEach((ms, k) => {
    const mv = base.dex.moves.get(ms.id);
    if (mv.category === 'Status' || mv.multihit) return;
    const r = CB.rolls(base, att, def, mv.id);
    if (!r || r.multi) return;
    const obs = [];
    for (let s = 0; s < 8; s++) {
      const b = C.restore(str); b.prng = new PRNG(C.seed4(4242 + s * 7 + k));
      const hp0 = b.p2.active[0].hp, before = b.log.length;
      try { C.step(b, `move ${k + 1}`, opp); } catch (e) { continue; }
      const lines = b.log.slice(before); let started = false, crit = false, dmg = null;
      const i1 = lines.findIndex(l => l.startsWith('|move|p1a')), i2 = lines.findIndex(l => l.startsWith('|move|p2a'));
      if (i1 < 0 || (i2 > -1 && i2 < i1) || lines.some(l => l.startsWith('|switch|p2a'))) continue;
      for (let i = i1 + 1; i < lines.length; i++) { if (lines[i].startsWith('|move|p2a')) break; if (lines[i].startsWith('|-crit|')) crit = true;
        if (lines[i].startsWith('|-damage|p2a') && !lines[i].includes('[from]')) { const hp = lines[i].split('|')[3].split(' ')[0]; dmg = hp0 - (hp === '0' ? 0 : parseInt(hp.split('/')[0], 10)); break; } }
      void started;
      if (dmg !== null && !crit && dmg < hp0) obs.push(dmg);
    }
    moves.push({ id: mv.id, calcMax: Math.max(...r.rolls), calcMin: Math.min(...r.rolls), simObserved: obs });
  });
  if (!moves.length) return;
  const side = s => ({ pokemon: s.pokemon.map(monJson), boosts: s.active[0].boosts, sr: !!s.sideConditions.stealthrock });
  out.push({ label, format, weather: base.field.weather || 'none', terrain: base.field.terrain || 'none', p1: side(base.p1), p2: side(base.p2), oppMove: oppMoveId, moves });
}
function perms(format, a, b, label) {
  const A = Teams.unpack(a), B = Teams.unpack(b);
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
    const ta = Teams.pack([A[i], ...A.filter((_, k) => k !== i)]), tb = Teams.pack([B[j], ...B.filter((_, k) => k !== j)]);
    dumpCase(format, ta, tb, label); dumpCase(format, tb, ta, label);
  }
}
perms('gen9ou', T.OU_A, T.OU_B, 'gen9ou');
perms('gen9nationaldexag', T.ND_A, T.ND_B, 'natdexag');
for (let i = 0; i < 250; i++) dumpCase('gen9randombattle', C.randTeam('gen9randombattle', 50000 + 2 * i), C.randTeam('gen9randombattle', 50001 + 2 * i), 'randbats');
fs.writeFileSync(__dirname + '/../data_g2_positions.json', JSON.stringify(out));
console.log('positions', out.length, 'move cases', out.reduce((p, q) => p + q.moves.length, 0));
