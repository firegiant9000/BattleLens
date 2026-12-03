'use strict';
// Experiment B — state cloning reliability and state reconstruction.
const C = require('../lib/common');
const T = require('../lib/teams');
const { Battle, Teams } = C;

function randomAdvance(battle, rnd, decisions) {
  for (let d = 0; d < decisions && !battle.ended; d++) {
    const c1 = C.legalChoices(battle, 'p1'), c2 = C.legalChoices(battle, 'p2');
    C.step(battle, c1.length ? c1[Math.floor(rnd() * c1.length)] : null, c2.length ? c2[Math.floor(rnd() * c2.length)] : null);
  }
}
// Continue two battles with the SAME choice stream; return true if logs stay identical.
function sameContinuation(x, y, seedN, decisions) {
  const base1 = x.log.length, base2 = y.log.length;
  const r = C.mulberry32(seedN);
  for (let d = 0; d < decisions && !x.ended; d++) {
    const c1 = C.legalChoices(x, 'p1'), c2 = C.legalChoices(x, 'p2');
    const a = c1.length ? c1[Math.floor(r() * c1.length)] : null;
    const b = c2.length ? c2[Math.floor(r() * c2.length)] : null;
    if (y && !y.ended) { // legal action sets must match too (catches e.g. a Z-Move wrongly re-offered)
      const d1 = C.legalChoices(y, 'p1'), d2 = C.legalChoices(y, 'p2');
      if (d1.join() !== c1.join() || d2.join() !== c2.join()) return { same: false, why: `legal actions differ: [${c1}] vs [${d1}] / [${c2}] vs [${d2}]` };
    }
    try { C.step(x, a, b); } catch (e) { return { same: false, why: 'truth threw ' + e.message }; }
    try { C.step(y, a, b); } catch (e) { return { same: false, why: 'copy rejected choice: ' + e.message.slice(0, 80) }; }
  }
  const strip = l => l.filter(s => !s.startsWith('|t:|'));
  const l1 = strip(x.log.slice(base1)), l2 = strip(y.log.slice(base2));
  for (let i = 0; i < Math.max(l1.length, l2.length); i++) {
    if (l1[i] !== l2[i]) return { same: false, why: `${l1[i]}  <>  ${l2[i]}` };
  }
  return { same: true };
}

// ---------------------------------------------------------------- B1
console.log('== B1: why does re-using one parsed JSON object corrupt later clones? ==');
{
  const b = C.makeBattle('gen9ou', T.OU_A, T.OU_B, [1, 2, 3, 4]);
  C.step(b, 'default', 'default'); C.step(b, 'move 4', 'move 1');
  const parsed = b.toJSON();                 // ONE shared object
  const logLenBefore = parsed.log.length;
  const first = Battle.fromJSON(parsed);
  console.log('  restored.log === parsed.log (same array object)?', first.log === parsed.log);
  const setShared = first.p1.pokemon[0].set === parsed.sides[0].pokemon[0].set;
  console.log('  restored pokemon.set === parsed set object?', setShared);
  C.step(first, 'move 1', 'move 2');
  console.log(`  parsed.log length before=${logLenBefore} after stepping the first clone=${parsed.log.length}`);
  C.assert(parsed.log.length > logLenBefore, 'stepping a clone MUTATES the shared parsed object (log array is aliased)');
  console.log('  parsed.log === ORIGINAL battle.log (toJSON does not copy the log)?', parsed.log === b.log, '| original battle log length is now', b.log.length);
  C.assert(parsed.log === b.log && b.log.length > logLenBefore, 'the ORIGINAL battle\'s log was also extended by the clone\'s turn: source, parsed object and every clone share one array');
  // Second clone from the now-polluted object: it inherits the first clone's future in its log,
  // and index-based fields (lastMoveLine, sentLogPos) now point into a log that other battles keep appending to.
  const second = Battle.fromJSON(parsed);
  C.assert(second.log === first.log, 'second clone shares its log array with the first clone');
  C.assert(second.log.some(l => l === '|turn|3') && second.turn === 2, 'second clone is at turn 2 but its log already contains "|turn|3"');
  // Does fresh parsing fully fix it? 200 clones from one string, each stepped, must all match.
  const str = C.snapshot(b); let bad = 0;
  const ref = C.restore(str); C.step(ref, 'move 1', 'move 2'); const refLog = ref.log.filter(s => !s.startsWith('|t:|')).join('\n');
  for (let i = 0; i < 200; i++) { const c = C.restore(str); C.step(c, 'move 1', 'move 2'); if (c.log.filter(s => !s.startsWith('|t:|')).join('\n') !== refLog) bad++; }
  C.assert(bad === 0, 'fresh JSON.parse per clone: 200/200 clones identical after one step');
  // Cheaper supported-ish alternative: structuredClone of the parsed object
  let bad2 = 0;
  for (let i = 0; i < 200; i++) { const c = Battle.fromJSON(structuredClone(parsed0())); C.step(c, 'move 1', 'move 2'); if (c.log.filter(s => !s.startsWith('|t:|')).join('\n') !== refLog) bad2++; }
  function parsed0() { return JSON.parse(str); }
  C.assert(bad2 === 0, 'structuredClone per clone also safe');
}

// ---------------------------------------------------------------- B2
console.log('\n== B2: property test — snapshot/restore must not change the future ==');
function propertyTest(format, mk, games, label) {
  let checks = 0, diverged = 0; const whys = [];
  for (let g = 0; g < games; g++) {
    const [a, bteam] = mk(g);
    const battle = C.makeBattle(format, a, bteam, C.seed4(5000 + g));
    const rnd = C.mulberry32(900 + g);
    while (!battle.ended && battle.turn < 150) {
      randomAdvance(battle, rnd, 1 + Math.floor(rnd() * 6));
      if (battle.ended) break;
      const copy = C.clone(battle);
      const truth = C.clone(battle); // also a clone, so the original keeps going untouched
      // requests must be identical
      const reqSame = JSON.stringify(copy.p1.activeRequest) === JSON.stringify(battle.p1.activeRequest) &&
        JSON.stringify(copy.p2.activeRequest) === JSON.stringify(battle.p2.activeRequest);
      const orig = battle; // step the ORIGINAL vs a clone: strongest check
      const snapshotForLater = C.snapshot(battle);
      const res = sameContinuation(orig, copy, 77 + checks, 4);
      checks++;
      if (!res.same || !reqSame) { diverged++; if (whys.length < 3) whys.push(res.why || 'request differs'); }
      void truth; void snapshotForLater;
    }
  }
  console.log(`  ${label}: ${checks} snapshot points, ${diverged} divergences`);
  whys.forEach(w => console.log('     e.g.', w));
  C.assert(diverged === 0, `${label}: original and restored clone stay log-identical for 4 further decisions`);
}
propertyTest('gen9randombattle', g => [C.randTeam('gen9randombattle', 2 * g + 101), C.randTeam('gen9randombattle', 2 * g + 102)], 60, 'gen9randombattle (60 games)');
propertyTest('gen9nationaldexag', () => [T.ND_A, T.ND_B], 30, 'gen9nationaldexag (30 games)');
propertyTest('gen9ou', () => [T.OU_A, T.OU_B], 30, 'gen9ou (30 games)');

// ---------------------------------------------------------------- B3
console.log('\n== B3: named mechanics survive snapshot/restore (scripted) ==');
const SCRIPT_A = Teams.pack(Teams.import(`
Iron Valiant @ Choice Scarf
Ability: Quark Drive
Tera Type: Fairy
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Close Combat
- Spirit Break
- Knock Off
- Encore

Ninetales-Alola @ Light Clay
Ability: Snow Warning
Tera Type: Water
EVs: 252 HP / 4 SpA / 252 Spe
Timid Nature
- Aurora Veil
- Encore
- Disable
- Freeze-Dry

Slowking-Galar @ Sitrus Berry
Ability: Regenerator
Tera Type: Water
EVs: 252 HP / 4 Def / 252 SpD
Sassy Nature
- Future Sight
- Sludge Bomb
- Chilly Reception
- Thunder Wave
`));
const SCRIPT_B = Teams.pack(Teams.import(`
Blissey @ Leftovers
Ability: Natural Cure
Tera Type: Fairy
EVs: 252 HP / 252 Def / 4 SpD
Bold Nature
- Soft-Boiled
- Seismic Toss
- Stealth Rock
- Protect

Garganacl @ Leftovers
Ability: Purifying Salt
Tera Type: Ghost
EVs: 252 HP / 4 Def / 252 SpD
Careful Nature
- Salt Cure
- Recover
- Protect
- Substitute

Corviknight @ Leftovers
Ability: Pressure
Tera Type: Dragon
EVs: 252 HP / 168 Def / 88 SpD
Impish Nature
- Brave Bird
- Roost
- Taunt
- U-turn
`));
{
  const b = C.makeBattle('gen9nationaldexag', SCRIPT_A, SCRIPT_B, [9, 9, 9, 9]);
  C.step(b, 'default', 'default');
  // T1: Valiant (Choice Scarf) Knock Off -> choice locked ; Blissey Stealth Rock
  C.step(b, 'move 3', 'move 3');
  let r = C.clone(b);
  const m = r.p1.activeRequest.active[0].moves;
  C.assert(m.filter(x => !x.disabled).length === 1 && !m[2].disabled, 'Choice lock: restored request offers only Knock Off');
  C.assert(r.p1.active[0].moveSlots[2].pp === b.p1.active[0].moveSlots[2].pp && r.p1.active[0].moveSlots[2].pp === 31, 'PP: Knock Off 31/32 after one use, preserved');
  C.assert(r.p2.active[0].item === '' && r.p2.active[0].itemState.knockedOff !== undefined || r.p2.active[0].item === '', 'Consumed/removed item: Blissey has no item after Knock Off, preserved');
  C.assert(!!r.p1.sideConditions.stealthrock, 'Entry hazard: Stealth Rock on p1 side preserved');
  // T2: switch to Ninetales (snow starts; takes rocks) ; Blissey Protect
  C.step(b, 'switch 2', 'move 4');
  // T3: Ninetales Aurora Veil ; Blissey Protect again (stall counter)
  C.step(b, 'move 1', 'move 4');
  r = C.clone(b);
  C.assert(r.field.weather === 'snowscape' && r.field.weatherState.duration === b.field.weatherState.duration, `Weather: snow with ${r.field.weatherState.duration} turns left, preserved`);
  C.assert(r.p1.sideConditions.auroraveil.duration === b.p1.sideConditions.auroraveil.duration && b.p1.sideConditions.auroraveil.duration === 7, `Screen: Aurora Veil duration ${r.p1.sideConditions.auroraveil.duration} (8 with Light Clay, minus one end-of-turn), preserved`);
  C.assert(!!b.p2.active[0].volatiles.stall && r.p2.active[0].volatiles.stall.counter === b.p2.active[0].volatiles.stall.counter, `Protect counter: stall volatile counter=${b.p2.active[0].volatiles.stall && b.p2.active[0].volatiles.stall.counter}, preserved`);
  // T4: Ninetales Encore (Blissey locked into Protect) ; Blissey Seismic Toss attempt
  C.step(b, 'move 2', 'move 2');
  r = C.clone(b);
  const enc = r.p2.active[0].volatiles.encore;
  C.assert(!!enc && enc.move === b.p2.active[0].volatiles.encore.move && enc.duration === b.p2.active[0].volatiles.encore.duration, `Encore: move=${enc && enc.move}, duration=${enc && enc.duration}, preserved`);
  const bm = r.p2.activeRequest.active[0].moves;
  C.assert(bm.filter(x => !x.disabled).length === 1, 'Encore: restored request offers exactly one move');
  // T5: Ninetales Disable ; Blissey (encored)
  const enMove = bm.findIndex(x => !x.disabled) + 1;
  C.step(b, 'move 3', `move ${enMove}`);
  r = C.clone(b);
  C.assert(JSON.stringify(Object.keys(r.p2.active[0].volatiles).sort()) === JSON.stringify(Object.keys(b.p2.active[0].volatiles).sort()), 'Disable/Encore volatiles identical after restore: ' + Object.keys(r.p2.active[0].volatiles).join(','));
  // Switch to Slowking: Future Sight (delayed), then check slot condition survives
  C.step(b, 'switch 3', C.legalChoices(b, 'p2', { gimmicks: false }).find(c => c.startsWith('move')));
  C.step(b, 'move 1', C.legalChoices(b, 'p2', { gimmicks: false }).find(c => c.startsWith('move')));
  r = C.clone(b);
  const fs = r.p2.slotConditions[0].futuremove;
  C.assert(!!fs && fs.endingTurn === b.p2.slotConditions[0].futuremove.endingTurn && fs.move === 'futuresight', `Delayed move: Future Sight pending, lands on turn ${fs && fs.endingTurn}, preserved`);
  // Continue both: Future Sight must land on the same turn with the same damage
  const res = sameContinuation(b, r, 4242, 5);
  C.assert(res.same, 'After restore, 5 more decisions (incl. Future Sight landing, screen/weather expiry) are log-identical' + (res.why ? ' :: ' + res.why : ''));
}
{
  // Forced switch pending request + substitute + taunt + tera used
  const b = C.makeBattle('gen9nationaldexag', SCRIPT_B, SCRIPT_A, [3, 1, 4, 1]);
  C.step(b, 'default', 'default');
  C.step(b, 'switch 2', 'move 1');              // Garganacl in, takes Close Combat
  if (b.p1.activeRequest.forceSwitch) {
    const r = C.clone(b);
    C.assert(JSON.stringify(r.p1.activeRequest) === JSON.stringify(b.p1.activeRequest) && r.p2.activeRequest.wait === true, 'Forced switch: pending forceSwitch request (and opponent wait) preserved');
    C.step(b, 'switch 3', null);
  } else {
    console.log('  (Garganacl survived; forcing a faint path instead)');
    let guard = 0; while (!b.p1.activeRequest.forceSwitch && !b.ended && guard++ < 50) C.step(b, C.legalChoices(b, 'p1', { gimmicks: false }).find(c => c === 'move 1') || C.legalChoices(b, 'p1')[0], 'move 1');
    const r = C.clone(b);
    C.assert(JSON.stringify(r.p1.activeRequest) === JSON.stringify(b.p1.activeRequest) && r.p2.activeRequest.wait === true, 'Forced switch: pending forceSwitch request (and opponent wait) preserved');
    C.assert(r.requestState === 'switch', 'Battle.requestState === "switch" preserved');
    const sw = C.legalChoices(r, 'p1')[0]; C.step(r, sw, null);
    C.assert(r.requestState === 'move', 'Restored battle accepts the forced switch and proceeds to the next move request');
  }
}
{
  const b = C.makeBattle('gen9ou', T.OU_B, T.OU_A, [8, 6, 7, 5]);
  C.step(b, 'default', 'default');
  C.step(b, 'switch 5', 'switch 6');            // Ogerpon-W vs Slowking-G
  C.step(b, 'move 4 terastallize', 'move 4');    // Substitute + Tera ; Thunder Wave fails into sub
  let r = C.clone(b);
  C.assert(!!r.p1.active[0].volatiles.substitute && r.p1.active[0].volatiles.substitute.hp === b.p1.active[0].volatiles.substitute.hp, `Substitute: sub HP ${r.p1.active[0].volatiles.substitute.hp} preserved`);
  C.assert(r.p1.active[0].terastallized === 'Water' && !r.p1.activeRequest.active[0].canTerastallize, 'Tera: used flag and Tera type preserved; no longer offered');
  C.assert(JSON.stringify(r.p1.active[0].getTypes()) === JSON.stringify(b.p1.active[0].getTypes()), 'Temporary type change (Tera) preserved: ' + r.p1.active[0].getTypes());
  C.assert(r.p1.active[0].species.name === b.p1.active[0].species.name, 'Form change preserved: ' + r.p1.active[0].species.name);
  C.step(b, 'switch 4', 'move 2');               // Corviknight in
  C.step(b, 'move 3', 'switch 5');               // Defog ... opp to Zamazenta
  C.step(b, 'move 2', 'move 4');                 // Roost ; Roar -> drag (forced random switch)
  r = C.clone(b);
  const res = sameContinuation(b, r, 99, 6);
  C.assert(res.same, 'OU scripted line: 6 further decisions log-identical after restore' + (res.why ? ' :: ' + res.why : ''));
}

// ---------------------------------------------------------------- B4
console.log('\n== B4: which fields does a from-scratch reconstruction need? (ablation) ==');
// Stand-in for "perfect tracking": take the TRUE mid-battle JSON, and build a reconstruction by
// starting a FRESH battle from the same teams and copying selected groups of fields over.
// Then check whether the reconstruction behaves like the truth for the next 3 decisions.
// This isolates WHICH state must be reconstructed; it does not test whether a player can observe it.
// Ablation by reverting: start from the TRUE state and revert one group of fields to the
// values they have in a fresh battle. Any key not named below falls into an "other_*" group,
// so nothing is silently skipped.
const MON_GROUP = {};
const addMon = (g, keys) => keys.forEach(k => { MON_GROUP[k] = g; });
addMon('hp_status', ['hp', 'maxhp', 'baseMaxhp', 'status', 'statusState', 'fainted', 'faintQueued']);
addMon('boosts', ['boosts']);
addMon('volatiles', ['volatiles']);
addMon('pp_moves', ['moveSlots']);
addMon('items_abilities', ['item', 'itemState', 'lastItem', 'usedItemThisTurn', 'ateBerry', 'ability', 'abilityState', 'baseAbility']);
addMon('forme_types_gimmick', ['species', 'baseSpecies', 'types', 'addedType', 'knownType', 'apparentType', 'terastallized', 'canTerastallize', 'canMegaEvo', 'canMegaEvoX', 'canMegaEvoY', 'canUltraBurst', 'canGigantamax', 'transformed', 'details', 'storedStats', 'baseStoredStats', 'speed', 'weighthg', 'formeRegression', 'teraType', 'illusion', 'hpType', 'hpPower', 'baseHpType', 'baseHpPower', 'gender']);
addMon('positions', ['position', 'isActive']);
const SIDE_GROUP = { sideConditions: 'side_conditions', slotConditions: 'side_conditions', zMoveUsed: 'gimmick_flags', dynamaxUsed: 'gimmick_flags',
  team: 'positions', active: 'positions', pokemonLeft: 'positions', faintedLastTurn: 'positions', faintedThisTurn: 'positions', totalFainted: 'positions',
  activeRequest: 'pending_request', choice: 'pending_request', lastMove: 'side_history', lastSelectedMove: 'side_history' };
const BATTLE_GROUP = { field: 'field', prng: 'prng', prngSeed: 'prng', requestState: 'pending_request', queue: 'pending_request', turn: 'turn_counter' };
const IGNORE_BATTLE = new Set(['sides', 'log', 'sentLogPos', 'inputLog', 'messageLog', 'hints', 'formatid', 'reportExactHP', 'reportPercentages', 'debugMode', 'rated', 'strictChoices', 'supportCancel']);
const ALL_GROUPS = new Set();
function revert(truthStr, freshStr, group) {
  const t = JSON.parse(truthStr), f = JSON.parse(freshStr);
  for (const k of Object.keys(t)) {
    if (IGNORE_BATTLE.has(k)) continue;
    const g = BATTLE_GROUP[k] || 'other_battle'; ALL_GROUPS.add(g);
    if (g === group) { if (k in f) t[k] = f[k]; else delete t[k]; }
  }
  for (let s = 0; s < 2; s++) {
    for (const k of Object.keys(t.sides[s])) {
      if (k === 'pokemon' || k === 'name' || k === 'id' || k === 'n' || k === 'avatar') continue;
      const g = SIDE_GROUP[k] || 'other_side'; ALL_GROUPS.add(g);
      if (g === group) { if (k in f.sides[s]) t.sides[s][k] = f.sides[s][k]; else delete t.sides[s][k]; }
    }
    for (let i = 0; i < t.sides[s].pokemon.length; i++) {
      const tp = t.sides[s].pokemon[i];
      // match by set identity: fresh battle has the same team order as the original team
      const fp = f.sides[s].pokemon.find(x => x.set.species === tp.set.species && x.set.name === tp.set.name) || f.sides[s].pokemon[i];
      for (const k of Object.keys(tp)) {
        if (k === 'set') continue;
        const g = MON_GROUP[k] || 'other_pokemon_history'; ALL_GROUPS.add(g);
        if (g === group) { if (k in fp) tp[k] = fp[k]; else delete tp[k]; }
      }
    }
  }
  return Battle.fromJSON(JSON.stringify(t));
}
const OTHER_KEYS = { other_battle: new Set(), other_side: new Set(), other_pokemon_history: new Set() };
function ablation(format, mk, games, label) {
  const stat = {};
  for (let g = 0; g < games; g++) {
    const [a, bt] = mk(g);
    const seed = C.seed4(7000 + g);
    const battle = C.makeBattle(format, a, bt, seed);
    const fresh = C.makeBattle(format, a, bt, seed);
    C.step(fresh, 'default', 'default');
    const freshStr = C.snapshot(fresh);
    const rnd = C.mulberry32(300 + g);
    randomAdvance(battle, rnd, 6 + Math.floor(rnd() * 30));
    if (battle.ended) continue;
    const truthStr = C.snapshot(battle);
    revert(truthStr, freshStr, null); // populate ALL_GROUPS
    { const t = JSON.parse(truthStr);
      for (const k of Object.keys(t)) if (!IGNORE_BATTLE.has(k) && !BATTLE_GROUP[k]) OTHER_KEYS.other_battle.add(k);
      for (const k of Object.keys(t.sides[0])) if (!SIDE_GROUP[k] && !['pokemon', 'name', 'id', 'n', 'avatar'].includes(k)) OTHER_KEYS.other_side.add(k);
      for (const k of Object.keys(t.sides[0].pokemon[0])) if (!MON_GROUP[k] && k !== 'set') OTHER_KEYS.other_pokemon_history.add(k); }
    for (const name of ['(none reverted)', ...ALL_GROUPS]) {
      const truth = C.restore(truthStr);
      let res;
      try { const rec = revert(truthStr, freshStr, name === '(none reverted)' ? null : name); res = sameContinuation(truth, rec, 55 + g, 3); }
      catch (e) { res = { same: false, why: 'threw: ' + e.message.slice(0, 70) }; }
      stat[name] = stat[name] || { n: 0, bad: 0, ex: '' };
      stat[name].n++; if (!res.same) { stat[name].bad++; if (!stat[name].ex) stat[name].ex = res.why; }
    }
  }
  console.log(`  ${label}: positions whose next 3 decisions DIVERGE from truth when one field group is reverted to its fresh-battle value`);
  const rows = Object.entries(stat).sort((x, y) => y[1].bad / y[1].n - x[1].bad / x[1].n);
  for (const [n, v] of rows) console.log(`    revert ${n.padEnd(22)} ${String(v.bad).padStart(3)}/${v.n}  ${(100 * v.bad / v.n).toFixed(0).padStart(3)}%`);
  return stat;
}
const st1 = ablation('gen9randombattle', g => [C.randTeam('gen9randombattle', 2 * g + 101), C.randTeam('gen9randombattle', 2 * g + 102)], 120, 'gen9randombattle, 120 positions');
C.assert(st1['(none reverted)'].bad === 0, 'control: reverting nothing reproduces the truth exactly');
const st2 = ablation('gen9nationaldexag', () => [T.ND_A, T.ND_B], 60, 'gen9nationaldexag, 60 positions');
C.assert(st2['(none reverted)'].bad === 0, 'natdex AG control: reverting nothing reproduces the truth exactly');
for (const [g, ks] of Object.entries(OTHER_KEYS)) console.log(`  keys in ${g}: ${[...ks].join(', ')}`);

// ---------------------------------------------------------------- B5
console.log('\n== B5: cost of the three reconstruction strategies ==');
{
  const a = T.OU_A, bt = T.OU_B, seed = [4, 3, 2, 1];
  const battle = C.makeBattle('gen9ou', a, bt, seed);
  const rnd = C.mulberry32(11); const inputs = [];
  // record choices so we can replay from turn 0
  for (let d = 0; d < 40 && !battle.ended; d++) {
    const c1 = C.legalChoices(battle, 'p1'), c2 = C.legalChoices(battle, 'p2');
    const x = c1.length ? c1[Math.floor(rnd() * c1.length)] : null, y = c2.length ? c2[Math.floor(rnd() * c2.length)] : null;
    inputs.push([x, y]); C.step(battle, x, y);
  }
  const str = C.snapshot(battle);
  let t0 = process.hrtime.bigint(); const N = 300;
  for (let i = 0; i < N; i++) C.restore(str);
  const tRestore = Number(process.hrtime.bigint() - t0) / 1e6 / N;
  t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i++) C.snapshot(battle);
  const tSnap = Number(process.hrtime.bigint() - t0) / 1e6 / N;
  t0 = process.hrtime.bigint(); const M = 30;
  for (let i = 0; i < M; i++) { const r = C.makeBattle('gen9ou', a, bt, seed); for (const [x, y] of inputs) C.step(r, x, y); }
  const tReplay = Number(process.hrtime.bigint() - t0) / 1e6 / M;
  const replayed = C.makeBattle('gen9ou', a, bt, seed); for (const [x, y] of inputs) C.step(replayed, x, y);
  const strip = l => l.filter(s => !s.startsWith('|t:|')).join('\n');
  C.assert(strip(replayed.log) === strip(battle.log), `replay-from-start with the same seed and inputs reproduces the battle exactly (turn ${battle.turn}, ${inputs.length} decisions)`);
  console.log(`  snapshot (toJSON+stringify): ${tSnap.toFixed(2)} ms | restore (parse+fromJSON): ${tRestore.toFixed(2)} ms | replay ${inputs.length} decisions from turn 0: ${tReplay.toFixed(1)} ms | state size ${(str.length / 1024).toFixed(0)} KB`);
}

// ---------------------------------------------------------------- B1b
console.log('\n== B1b: reproduce the round-1 "Infinite loop" failure and tie it to the shared log ==');
{
  const b = C.makeBattle('gen9nationaldexag', T.ND_A, T.ND_B, [1, 2, 3, 4]);
  C.step(b, 'default', 'default');
  const shared = JSON.parse(C.snapshot(b)); // one parsed object reused for every clone, as in round 1
  const startLen = shared.log.length;
  let ok = 0, firstErr = null, lenAtErr = null, sentPos = null;
  for (let i = 0; i < 300; i++) {
    try { const c = Battle.fromJSON(shared); c.prng = new C.PRNG([i, 1, 2, 3]); sentPos = c.sentLogPos; C.step(c, 'move 1', 'move 1'); ok++; }
    catch (e) { if (!firstErr) { firstErr = e.message.slice(0, 40); lenAtErr = shared.log.length; } }
  }
  console.log(`  shared object: ${ok}/300 clones succeeded; first error "${firstErr}" when shared log had grown from ${startLen} to ${lenAtErr} lines (clone's sentLogPos=${sentPos})`);
  C.assert(ok < 300 && /Infinite loop/.test(firstErr || ''), 'round-1 failure reproduced: later clones throw "Infinite loop"');
  C.assert(lenAtErr - sentPos > 1000, 'the throw happens exactly when log.length - sentLogPos exceeds the simulator\'s 1000-line guard');
  let ok2 = 0; const str = C.snapshot(b);
  for (let i = 0; i < 300; i++) { try { const c = C.restore(str); c.prng = new C.PRNG([i, 1, 2, 3]); C.step(c, 'move 1', 'move 1'); ok2++; } catch (e) { /* count */ } }
  C.assert(ok2 === 300, 'fresh parse per clone: 300/300');
  // Local workaround that keeps a single parse: give every clone its own copy of the log array.
  const sharedClean = JSON.parse(str); let ok3 = 0;
  for (let i = 0; i < 300; i++) { try { const c = Battle.fromJSON({ ...sharedClean, log: sharedClean.log.slice() }); c.prng = new C.PRNG([i, 1, 2, 3]); C.step(c, 'move 1', 'move 1'); ok3++; } catch (e) { /* count */ } }
  console.log(`  shared parsed object with ONLY the log array copied per clone: ${ok3}/300 succeeded (other nested objects are rebuilt by deserializeWithRefs; pokemon.set objects remain shared)`);
}
