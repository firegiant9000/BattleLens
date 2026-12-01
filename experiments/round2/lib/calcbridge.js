'use strict';
// Bridge: simulator Pokémon -> @smogon/calc objects. @smogon/calc is an INDEPENDENT implementation
// of the damage formula, so comparing it with the simulator is a real differential test.
const calc = require('@smogon/calc');
const gen = calc.Generations.get(9);

const STATUS = { brn: 'brn', par: 'par', psn: 'psn', tox: 'tox', slp: 'slp', frz: 'frz' };
const WEATHER = { sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', hail: 'Hail', desolateland: 'Harsh Sunshine', primordialsea: 'Heavy Rain', deltastream: 'Strong Winds' };
const TERRAIN = { electricterrain: 'Electric', grassyterrain: 'Grassy', mistyterrain: 'Misty', psychicterrain: 'Psychic' };

// Abilities whose stat change the simulator has ALREADY applied to `boosts` on entry.
// The calculator would apply them a second time, so the bridge neutralises them (naive=false).
const ENTRY_BOOST = new Set(['intimidate', 'download', 'intrepidsword', 'dauntlessshield', 'embodyaspectteal', 'embodyaspectwellspring', 'embodyaspecthearthflame', 'embodyaspectcornerstone', 'supersweetsyrup']);
let NAIVE = false;
function setNaive(v) { NAIVE = v; }

function toCalcPokemon(p) {
  const set = p.set;
  let abilityName = p.battle.dex.abilities.get(p.ability).name;
  let boostedStat;
  if (!NAIVE) {
    if (ENTRY_BOOST.has(p.ability)) abilityName = 'Illuminate';
    const v = p.volatiles.protosynthesis || p.volatiles.quarkdrive; // Booster Energy / weather / terrain already resolved by the sim
    if (v && v.bestStat) boostedStat = v.bestStat;
  }
  const opts = {
    level: p.level, item: p.item ? p.battle.dex.items.get(p.item).name : undefined,
    ability: abilityName, nature: set.nature || 'Serious', boostedStat,
    evs: set.evs, ivs: set.ivs, boosts: { ...p.boosts }, status: STATUS[p.status] || '',
    curHP: p.hp, teraType: p.terastallized || undefined, gender: p.gender || undefined,
    abilityOn: NAIVE ? true : !!(p.volatiles.flashfire || p.volatiles.slowstart || p.volatiles.unburden),
  };
  try { return new calc.Pokemon(gen, p.species.name, opts); } catch (e) { return null; }
}
function toCalcField(battle, attackerSide, defenderSide) {
  const sc = s => ({ isSR: !!s.sideConditions.stealthrock, spikes: s.sideConditions.spikes ? s.sideConditions.spikes.layers : 0,
    isReflect: !!s.sideConditions.reflect, isLightScreen: !!s.sideConditions.lightscreen, isAuroraVeil: !!s.sideConditions.auroraveil, isTailwind: !!s.sideConditions.tailwind });
  return new calc.Field({ gameType: 'Singles', weather: WEATHER[battle.field.weather] || undefined, terrain: TERRAIN[battle.field.terrain] || undefined,
    attackerSide: sc(attackerSide), defenderSide: sc(defenderSide) });
}
// Damage rolls (16 values, or a single number) for attacker's move slot k against defender.
function rolls(battle, attacker, defender, moveId, opts = {}) {
  const a = toCalcPokemon(attacker), d = toCalcPokemon(defender);
  if (!a || !d) return null;
  let mv;
  try { mv = new calc.Move(gen, battle.dex.moves.get(moveId).name, { isCrit: !!opts.crit }); } catch (e) { return null; }
  let r;
  try { r = calc.calculate(gen, a, d, mv, toCalcField(battle, attacker.side, defender.side)); } catch (e) { return null; }
  let dmg = r.damage;
  if (typeof dmg === 'number') dmg = [dmg];
  if (Array.isArray(dmg[0])) return { multi: true, rolls: dmg, desc: safeDesc(r) };
  return { multi: false, rolls: dmg, desc: safeDesc(r) };
}
function safeDesc(r) { try { return r.desc(); } catch (e) { return ''; } }
function expectedPct(battle, attacker, defender, moveId) {
  const r = rolls(battle, attacker, defender, moveId);
  if (!r || r.multi) return r && r.multi ? avg(r.rolls[0]) * r.rolls.length / defender.maxhp : 0;
  return avg(r.rolls) / defender.maxhp;
}
const avg = a => a.reduce((p, q) => p + q, 0) / a.length;

module.exports = { setNaive, toCalcPokemon, toCalcField, rolls, expectedPct, calc, gen };
