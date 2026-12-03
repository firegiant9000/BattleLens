'use strict';
// Experiment G1 — differential test: @smogon/calc (independent damage implementation) vs the official simulator.
// For many turn-1 matchups we let ONE side attack and the other use a non-interfering action, across many seeds,
// and check that every observed non-critical, non-missed hit lies inside the calculator's 16-roll set.
// Critical hits are checked separately against the calculator's crit rolls. Nothing here compares the simulator with itself.
const fs = require('fs');
const C = require('../lib/common');
const CB = require('../lib/calcbridge');
const T = require('../lib/teams');
const { Teams, PRNG } = C;

function parseDamage(logLines, targetIdent) {
  // returns {hit, crit, miss, immune, damageHPBefore/After...} from the omniscient log for the first damaging move
  let crit = false, miss = false, immune = false, moved = false, extra = [];
  for (const l of logLines) {
    if (l.startsWith('|move|p1a')) { moved = true; continue; }
    if (!moved) continue;
    if (l.startsWith('|move|p2a')) break; // only events caused by p1's move
    if (l.startsWith('|-crit|')) crit = true;
    if (l.startsWith('|-miss|')) miss = true;
    if (l.startsWith('|-immune|') || l.startsWith('|-fail|')) immune = true;
    if (l.startsWith('|-activate|') || l.startsWith('|-enditem|') || l.startsWith('|-item|') || l.startsWith('|-ability|') || l.startsWith('|-formechange|') || l.startsWith('|-sidestart|') || l.startsWith('|-start|')) extra.push(l.split('|').slice(1, 4).join('|'));
  }
  return { crit, miss, immune, moved, extra };
}

if (process.argv.includes('--naive')) CB.setNaive(true);
const stats = { cases: 0, hits: 0, inRange: 0, outRange: 0, crits: 0, critIn: 0, critOut: 0, skippedMulti: 0, skippedNoCalc: 0, misses: 0 };
const mismatches = {};
function runCase(format, t1, t2, label) {
  const base = C.makeBattle(format, t1, t2, [1, 2, 3, 4]);
  C.step(base, 'default', 'default');
  const att = base.p1.active[0], def = base.p2.active[0];
  const str = C.snapshot(base);
  const oppChoice = C.legalChoices(base, 'p2', { gimmicks: false });
  for (let k = 0; k < att.moveSlots.length; k++) {
    const mv = base.dex.moves.get(att.moveSlots[k].id);
    if (mv.category === 'Status') continue;
    stats.cases++;
    const r = CB.rolls(base, att, def, mv.id);
    const rc = CB.rolls(base, att, def, mv.id, { crit: true });
    if (!r) { stats.skippedNoCalc++; continue; }
    if (r.multi || mv.multihit) { stats.skippedMulti++; continue; }
    const set = new Set(r.rolls), cset = new Set(rc ? rc.rolls : []);
    for (let s = 0; s < 12; s++) {
      const b = C.restore(str); b.prng = new PRNG(C.seed4(31337 + s * 101 + k));
      const hpBefore = b.p2.active[0].hp, before = b.log.length;
      // Opponent picks a status/slow option: we only read damage dealt to it BEFORE it acts or after — isolate by reading the first -damage on p2a.
      try { C.step(b, `move ${k + 1}`, oppChoice[0]); } catch (e) { continue; }
      const lines = b.log.slice(before);
      const info = parseDamage(lines);
      if (!info.moved) continue;
      // first |-damage|p2a line after p1's move line
      let dmg = null, started = false, own = `|move|p1a: ${att.name}|${mv.name}`;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('|move|p1a')) { started = true; continue; }
        if (started && lines[i].startsWith('|move|p2a')) break;
        if (started && lines[i].startsWith('|-damage|p2a') && !lines[i].includes('[from]')) {
          const hp = lines[i].split('|')[3].split(' ')[0];
          const after = hp === '0' ? 0 : parseInt(hp.split('/')[0], 10);
          dmg = hpBefore - after; break;
        }
      }
      void own;
      if (info.miss) { stats.misses++; continue; }
      if (dmg === null) continue; // immune, protected, etc.
      // If p2 moved first and changed HP (recoil, healing), hpBefore may be stale: only keep cases where p1 moved first or p2 did not alter its own HP
      const p2First = lines.findIndex(l => l.startsWith('|move|p2a')) > -1 && lines.findIndex(l => l.startsWith('|move|p2a')) < lines.findIndex(l => l.startsWith('|move|p1a'));
      const p2Switched = lines.some(l => l.startsWith('|switch|p2a'));
      if (p2First || p2Switched) continue;
      const overkill = dmg === hpBefore; // damage capped by remaining HP
      if (info.crit) {
        stats.crits++;
        if (cset.has(dmg) || (overkill && Math.max(...cset) >= dmg)) stats.critIn++; else { stats.critOut++; note('CRIT', label, att, def, mv, dmg, [...cset], r.desc, info.extra); }
      } else {
        stats.hits++;
        if (set.has(dmg) || (overkill && Math.max(...set) >= dmg)) stats.inRange++; else { stats.outRange++; note('HIT', label, att, def, mv, dmg, r.rolls, r.desc, info.extra); }
      }
    }
  }
}
function note(kind, label, att, def, mv, dmg, rollsArr, desc, extra) {
  const key = `${att.species.name} [${att.battle.dex.abilities.get(att.ability).name}/${att.item || 'no item'}] ${mv.name} -> ${def.species.name} [${def.battle.dex.abilities.get(def.ability).name}/${def.item || 'no item'}]`;
  if (!mismatches[key]) mismatches[key] = { kind, label, observed: new Set(), calc: `${Math.min(...rollsArr)}-${Math.max(...rollsArr)}`, n: 0, extra: new Set() };
  mismatches[key].observed.add(dmg); mismatches[key].n++; extra.forEach(e => mismatches[key].extra.add(e));
}

// Random-battle leads: 400 seeded matchups (broad coverage of species, items, abilities)
for (let i = 0; i < 400; i++) runCase('gen9randombattle', C.randTeam('gen9randombattle', 50000 + 2 * i), C.randTeam('gen9randombattle', 50001 + 2 * i), 'randbats');
const afterRand = { ...stats };
// Hand-built OU and NatDex teams: every lead permutation
function perms(format, a, b, label) {
  const A = Teams.unpack(a), B = Teams.unpack(b);
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
    const ta = Teams.pack([A[i], ...A.filter((_, k) => k !== i)]), tb = Teams.pack([B[j], ...B.filter((_, k) => k !== j)]);
    runCase(format, ta, tb, label); runCase(format, tb, ta, label);
  }
}
perms('gen9ou', T.OU_A, T.OU_B, 'gen9ou');
perms('gen9nationaldexag', T.ND_A, T.ND_B, 'natdexag');

console.log(`== G1: @smogon/calc vs official simulator, turn-1 single-hit damage (${process.argv.includes('--naive') ? 'NAIVE bridge' : 'corrected bridge'}) ==`);
console.log(`  move cases: ${stats.cases} (random battle ${afterRand.cases}, hand-built OU/NatDex ${stats.cases - afterRand.cases}); skipped multi-hit: ${stats.skippedMulti}; calc could not build: ${stats.skippedNoCalc}`);
console.log(`  non-critical hits observed: ${stats.hits} -> inside calc roll set: ${stats.inRange} (${(100 * stats.inRange / stats.hits).toFixed(2)}%), outside: ${stats.outRange}`);
console.log(`  critical hits observed:     ${stats.crits} -> inside calc crit roll set: ${stats.critIn} (${(100 * stats.critIn / Math.max(1, stats.crits)).toFixed(2)}%), outside: ${stats.critOut}`);
console.log(`  misses observed (excluded, not errors): ${stats.misses}`);
const keys = Object.keys(mismatches);
console.log(`  distinct mismatching matchups: ${keys.length}`);
for (const k of keys.slice(0, 40)) { const m = mismatches[k]; console.log(`   [${m.label}/${m.kind}] ${k}: sim ${[...m.observed].slice(0, 5).join(',')} vs calc ${m.calc}${m.extra.size ? '  {' + [...m.extra].slice(0, 3).join('; ') + '}' : ''}`); }
if (!process.argv.includes('--naive')) fs.writeFileSync(__dirname + '/../out_g_mismatches.json', JSON.stringify(Object.fromEntries(keys.map(k => [k, { ...mismatches[k], observed: [...mismatches[k].observed], extra: [...mismatches[k].extra] }])), null, 1));
