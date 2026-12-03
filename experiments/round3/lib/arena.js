'use strict';
// Round-3 supplement: a minimal in-process "arena". New code; the round-2 bundle is used read-only.
// Differences from round 2's lib/agents.js: the generation is a parameter, every game returns a compact
// reproducible record, and errors are COUNTED and returned instead of being silently replaced by a fallback.
const R2 = process.env.BATTLELENS_R2 || '/home/claude/battlelens-r2';
const C = require(R2 + '/lib/common');
const calc = require(R2 + '/node_modules/@smogon/calc');
const zlib = require('zlib');
const crypto = require('crypto');

const STATUS = { brn: 'brn', par: 'par', psn: 'psn', tox: 'tox', slp: 'slp', frz: 'frz' };
const WEATHER = { sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', hail: 'Hail' };
const TERRAIN = { electricterrain: 'Electric', grassyterrain: 'Grassy', mistyterrain: 'Misty', psychicterrain: 'Psychic' };
const ENTRY_BOOST = new Set(['intimidate', 'download', 'intrepidsword', 'dauntlessshield', 'embodyaspectteal', 'embodyaspectwellspring', 'embodyaspecthearthflame', 'embodyaspectcornerstone', 'supersweetsyrup']);
const genOf = format => parseInt(format.match(/^gen(\d)/)[1], 10);

function toCalc(gen, p) {
  const set = p.set; let ability = p.battle.dex.abilities.get(p.ability).name; let boostedStat;
  if (ENTRY_BOOST.has(p.ability)) ability = 'Illuminate';
  const v = p.volatiles.protosynthesis || p.volatiles.quarkdrive; if (v && v.bestStat) boostedStat = v.bestStat;
  try {
    return new calc.Pokemon(gen, p.species.name, { level: p.level, item: p.item ? p.battle.dex.items.get(p.item).name : undefined, ability, boostedStat,
      nature: set.nature || 'Serious', evs: set.evs, ivs: set.ivs, boosts: { ...p.boosts }, status: STATUS[p.status] || '', curHP: p.hp,
      teraType: p.terastallized || undefined, gender: p.gender || undefined, abilityOn: !!(p.volatiles.flashfire || p.volatiles.slowstart || p.volatiles.unburden) });
  } catch (e) { return null; }
}
function bestDamage(gen, battle, att, def) {
  let best = 0, bestIdx = -1;
  if (!att || !def || att.fainted || def.fainted) return { best, bestIdx };
  const a = toCalc(gen, att), d = toCalc(gen, def); if (!a || !d) return { best, bestIdx };
  const sc = s => ({ isSR: !!s.sideConditions.stealthrock, isReflect: !!s.sideConditions.reflect, isLightScreen: !!s.sideConditions.lightscreen, isAuroraVeil: !!s.sideConditions.auroraveil });
  let field; try { field = new calc.Field({ gameType: 'Singles', weather: WEATHER[battle.field.weather], terrain: TERRAIN[battle.field.terrain], attackerSide: sc(att.side), defenderSide: sc(def.side) }); } catch (e) { return { best, bestIdx }; }
  att.moveSlots.forEach((ms, i) => {
    if (ms.pp <= 0 || ms.disabled) return;
    const mv = battle.dex.moves.get(ms.id); if (mv.category === 'Status') return;
    let e = 0;
    try { const r = calc.calculate(gen, a, d, new calc.Move(gen, mv.name), field); let dm = r.damage; if (typeof dm === 'number') dm = [dm];
      e = Array.isArray(dm[0]) ? dm.reduce((p, h) => p + h.reduce((x, y) => x + y, 0) / h.length, 0) : dm.reduce((x, y) => x + y, 0) / dm.length; e /= def.maxhp; } catch (err) { e = 0; }
    e *= (mv.accuracy === true ? 1 : mv.accuracy / 100);
    if (e > best) { best = e; bestIdx = i; }
  });
  return { best, bestIdx };
}
const FEATURES = ['hp_sum', 'alive', 'active_hp', 'statused', 'rocks', 'spikes', 'tspikes', 'web', 'screens', 'off_boost', 'def_boost', 'spe_boost', 'faster', 'best_dmg', 'can_ko', 'ko_first', 'tera_left'];
function sideFeatures(gen, battle, me, opp) {
  const a = me.active[0], o = opp.active[0], f = {};
  f.hp_sum = C.hpFrac(me); f.alive = C.alive(me) / me.pokemon.length; f.active_hp = a && !a.fainted ? a.hp / a.maxhp : 0;
  f.statused = me.pokemon.filter(p => !p.fainted && p.status).length / me.pokemon.length;
  f.rocks = me.sideConditions.stealthrock ? 1 : 0; f.spikes = me.sideConditions.spikes ? me.sideConditions.spikes.layers / 3 : 0;
  f.tspikes = me.sideConditions.toxicspikes ? me.sideConditions.toxicspikes.layers / 2 : 0; f.web = me.sideConditions.stickyweb ? 1 : 0;
  f.screens = (me.sideConditions.reflect ? 1 : 0) + (me.sideConditions.lightscreen ? 1 : 0) + (me.sideConditions.auroraveil ? 2 : 0);
  f.off_boost = a ? Math.max(a.boosts.atk, a.boosts.spa) / 6 : 0; f.def_boost = a ? (a.boosts.def + a.boosts.spd) / 12 : 0; f.spe_boost = a ? a.boosts.spe / 6 : 0;
  let sa = 0, so = 0; try { sa = a.getActionSpeed(); so = o.getActionSpeed(); } catch (e) { /* fainted */ }
  f.faster = sa > so ? 1 : sa < so ? 0 : 0.5;
  const bd = bestDamage(gen, battle, a, o); f.best_dmg = Math.min(bd.best, 1.5);
  const oHp = o && !o.fainted ? o.hp / o.maxhp : 1; f.can_ko = bd.best >= oHp ? 1 : 0; f.ko_first = f.can_ko && f.faster === 1 ? 1 : 0;
  f.tera_left = me.pokemon.some(p => p.canTerastallize) ? 1 : 0;
  return f;
}
function features(gen, battle) { const x = sideFeatures(gen, battle, battle.p1, battle.p2), y = sideFeatures(gen, battle, battle.p2, battle.p1); return FEATURES.map(k => x[k] - y[k]); }

// ---- policies. Each returns a choice string. "eager" adds Mega Evolution / Z-Move when the request offers them.
function eager(battle, sid, choice) {
  if (!choice || !choice.startsWith('move')) return choice;
  const act = battle[sid].activeRequest.active && battle[sid].activeRequest.active[0]; if (!act) return choice;
  const k = +choice.split(' ')[1] - 1;
  if (act.canMegaEvo) return choice + ' mega';
  if (act.canZMove && act.canZMove[k]) return choice + ' zmove';
  return choice;
}
function maxDamage(gen, eps) {
  return (battle, sid, rnd) => {
    const c = C.legalChoices(battle, sid, { gimmicks: false }); if (!c.length) return null;
    if (eps && rnd() < eps) return eager(battle, sid, c[Math.floor(rnd() * c.length)]);
    const me = battle[sid], opp = me.foe, moves = c.filter(x => x.startsWith('move'));
    if (!moves.length) { let best = c[0], bv = -1; for (const ch of c) { const p = me.pokemon[+ch.split(' ')[1] - 1]; const v = bestDamage(gen, battle, p, opp.active[0]).best; if (v > bv) { bv = v; best = ch; } } return best; }
    const want = `move ${bestDamage(gen, battle, me.active[0], opp.active[0]).bestIdx + 1}`;
    return eager(battle, sid, moves.includes(want) ? want : moves[Math.floor(rnd() * moves.length)]);
  };
}
// A slightly less naive scripted player: leaves a bad matchup when a teammate has a clearly better one.
function heuristic(gen, eps) {
  const md = maxDamage(gen, 0);
  return (battle, sid, rnd) => {
    const c = C.legalChoices(battle, sid, { gimmicks: false }); if (!c.length) return null;
    if (eps && rnd() < eps) return eager(battle, sid, c[Math.floor(rnd() * c.length)]);
    const me = battle[sid], opp = me.foe, sw = c.filter(x => x.startsWith('switch')), mv = c.filter(x => x.startsWith('move'));
    if (mv.length && sw.length) {
      const mine = bestDamage(gen, battle, me.active[0], opp.active[0]).best, theirs = bestDamage(gen, battle, opp.active[0], me.active[0]).best;
      if (mine < 0.2 && theirs > 0.3) {
        let best = null, bv = 0.4; // need a teammate that hits for 40%+ and takes under 50%
        for (const ch of sw) { const p = me.pokemon[+ch.split(' ')[1] - 1]; const out = bestDamage(gen, battle, p, opp.active[0]).best, inn = bestDamage(gen, battle, opp.active[0], p).best; if (out > bv && inn < 0.5) { bv = out; best = ch; } }
        if (best) return best;
      }
    }
    return md(battle, sid, rnd);
  };
}

// ---- one game. Returns a reproducible record; errors are counted, never hidden.
function playGame(format, t1, t2, seedN, pol1, pol2, opts = {}) {
  const battle = C.makeBattle(format, t1, t2, C.seed4(seedN));
  const r1 = C.mulberry32(seedN * 3 + 1), r2 = C.mulberry32(seedN * 5 + 2);
  const rec = { format, seed: seedN, t1, t2, choices: [], errors: [], states: [] };
  if (battle.requestState === 'teampreview') { C.step(battle, 'default', 'default'); rec.choices.push(['default', 'default']); }
  while (!battle.ended && battle.turn < (opts.maxTurns || 250)) {
    if (opts.onState && battle.requestState === 'move') opts.onState(battle, rec);
    const n1 = C.legalChoices(battle, 'p1').length > 0, n2 = C.legalChoices(battle, 'p2').length > 0;
    let c1 = n1 ? pol1(battle, 'p1', r1) : null, c2 = n2 ? pol2(battle, 'p2', r2) : null;
    try { C.step(battle, c1, c2); }
    catch (e) {
      rec.errors.push({ turn: battle.turn, c1, c2, message: e.message.slice(0, 120) });
      battle.undoChoice('p1'); battle.undoChoice('p2');
      c1 = n1 ? C.legalChoices(battle, 'p1', { gimmicks: false })[0] : null; c2 = n2 ? C.legalChoices(battle, 'p2', { gimmicks: false })[0] : null;
      C.step(battle, c1, c2);
    }
    rec.choices.push([c1, c2]);
  }
  rec.turns = battle.turn; rec.winner = !battle.ended ? 'unfinished' : battle.winner === 'P1' ? 'p1' : battle.winner === 'P2' ? 'p2' : 'tie';
  const logText = battle.log.filter(l => !l.startsWith('|t:|')).join('\n');
  rec.logHash = crypto.createHash('sha256').update(logText).digest('hex').slice(0, 16);
  if (opts.sizes) { rec.logGz = zlib.gzipSync(logText).length; rec.logRaw = logText.length; }
  return rec;
}
// Replay a compact record (format, seed, teams, choices) and return the log hash.
function replay(rec) {
  const battle = C.makeBattle(rec.format, rec.t1, rec.t2, C.seed4(rec.seed));
  for (const [a, b] of rec.choices) C.step(battle, a, b);
  return crypto.createHash('sha256').update(battle.log.filter(l => !l.startsWith('|t:|')).join('\n')).digest('hex').slice(0, 16);
}
module.exports = { C, calc, genOf, FEATURES, features, bestDamage, maxDamage, heuristic, playGame, replay, zlib };
