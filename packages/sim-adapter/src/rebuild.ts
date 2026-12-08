import ps from 'pokemon-showdown';
import type { Battle, Pokemon } from 'pokemon-showdown';
import { SIDE_IDS, SimulatorError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import { create, reseed } from './battle.js';
import { requireFormat, simulate, toSimSeed, unwrap, wrap } from './handle.js';
import type { SimBattle, SimFormat } from './handle.js';
import type { LookingPokemon, OpposingPokemon, PositionDescription } from './position.js';

type SimSet = NonNullable<ReturnType<typeof ps.Teams.unpack>>[number];
type Dex = ReturnType<typeof ps.Dex.forFormat>;
type Stand = InstanceType<typeof ps.PRNG>;
type Described = LookingPokemon | OpposingPokemon;

const STAT_KEYS = ['atk', 'def', 'spa', 'spd', 'spe'] as const;
/** The most Pokémon a side has in a random battle; the simulator's `totalFainted` counts down from the team it started with. */
const FULL_TEAM = 6;

const toId = (text: string) => ps.Dex.toID(text);

function isLooking(pokemon: Described): pokemon is LookingPokemon {
  return 'maxHp' in pokemon;
}

/**
 * Builds a new singles battle at the described position: the teams, then each Pokémon's state. A description it cannot
 * build, and a state it does not know how to set, throw SimulatorError; it never returns a battle with part of the
 * description left out. It reads nothing but its argument.
 *
 * Choices where the description is silent (decision 0040 lists them):
 * - Opposing HP is `numerator` when `denominator` is the rebuilt Pokémon's maximum HP, else
 *   `max(1, floor(maxHp * numerator / denominator))`; a fainted Pokémon has 0. The looking side's maximum HP is given.
 * - Without `statusExact`, a bad poison's stage is the number of turns since the later of `statusBegan` and
 *   `enteredTurn` (0 when `statusBegan` is null); a sleep's length is drawn from a generator started at
 *   `description.seed`, conditional on the turns slept so far (0 when `statusBegan` is null).
 * - `totalFainted` is the team's size minus what it has left: six for the opposing side, the described team's size for the looking side.
 * - The looking side's stats are given, so each is reproduced by a spread (neutral nature) found with the simulator's own
 *   formula: the first of EV 85, 84, 252 down to 0, with IV 31, 0, 30 down to 1, that computes the described stat. The
 *   simulator recomputes stats from the set whenever a Pokémon switches out or changes forme permanently, so a spread
 *   that only matches once would drift.
 */
export function rebuild(description: PositionDescription): SimBattle {
  const format = requireFormat(description.format);
  if (format.gameType !== 'singles') {
    throw new SimulatorError(`format ${format.id} is ${format.gameType}; only singles is handled`);
  }
  // Validation runs inside `simulate` so that a malformed description (a missing field, a wrong type) is a SimulatorError too.
  return simulate('rebuilding the position', () => wrap(build(description, validate(description, format), format)));
}

// ---------------------------------------------------------------------------------------------------------
// Validation: everything that can be refused is refused before a battle is built.

function sideOf(description: PositionDescription, side: SideId) {
  return side === description.lookingSide ? description.looking : description.opposing;
}

function unsupported(what: string): never {
  throw new SimulatorError(`rebuild cannot set ${what} yet`);
}

function validate(description: PositionDescription, format: SimFormat): Record<SideId, readonly Described[]> {
  const dex = ps.Dex.forFormat(format);
  if (!SIDE_IDS.includes(description.lookingSide)) {
    throw new SimulatorError(`the looking side is ${JSON.stringify(description.lookingSide)}, not p1 or p2`);
  }
  if (!Number.isInteger(description.turn) || description.turn < 1) {
    throw new SimulatorError(`the turn is ${description.turn}; a move request needs a whole turn from 1`);
  }
  if (description.weather !== null) unsupported(`weather ${description.weather.id}`);
  if (description.terrain !== null) unsupported(`terrain ${description.terrain.id}`);
  for (const effect of description.field) unsupported(`the field effect ${effect.id}`);

  const ordered = {} as Record<SideId, readonly Described[]>;
  for (const id of SIDE_IDS) {
    const side = sideOf(description, id);
    for (const effect of side.conditions) unsupported(`the side condition ${effect.id} on ${id}`);
    for (const effect of side.slotConditions) unsupported(`the slot condition ${effect.id} on ${id}`);
    const team: readonly Described[] = side.team;
    if (team.length < 1 || team.length > FULL_TEAM) {
      throw new SimulatorError(`${id} lists ${team.length} Pokémon; a side has from 1 to ${FULL_TEAM}`);
    }
    const active = team.filter((pokemon) => pokemon.active);
    const lead = active[0];
    if (active.length !== 1 || lead === undefined) {
      throw new SimulatorError(`${id} has ${active.length} active Pokémon; a move request needs exactly one`);
    }
    if (lead.fainted) throw new SimulatorError(`the active ${lead.name} of ${id} has fainted; a forced switch is not a move request`);
    if (new Set(team.map((pokemon) => pokemon.name)).size !== team.length) {
      throw new SimulatorError(`${id} lists two Pokémon with the same name`);
    }
    for (const pokemon of team) validatePokemon(dex, id, pokemon, description.turn, side.teraUsed);
    ordered[id] = [lead, ...team.filter((pokemon) => pokemon !== lead)];
  }
  const opposing = description.opposing;
  const unfainted = opposing.team.filter((pokemon) => !pokemon.fainted).length;
  const fainted = opposing.team.length - unfainted;
  if (!Number.isInteger(opposing.left) || opposing.left < unfainted || opposing.left > FULL_TEAM - fainted) {
    throw new SimulatorError(
      `the opposing side has ${opposing.left} left; it lists ${unfainted} that have not fainted and ${fainted} that have, and a side has ${FULL_TEAM}`,
    );
  }
  if (opposing.team.length === FULL_TEAM && opposing.left !== unfainted) {
    throw new SimulatorError(`the opposing side lists all ${FULL_TEAM} Pokémon, ${unfainted} not fainted, but has ${opposing.left} left`);
  }
  return ordered;
}

const STATUSES = ['', 'brn', 'par', 'slp', 'frz', 'psn', 'tox'];
const BOOST_KEYS = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'] as const;

function validatePokemon(dex: Dex, side: SideId, pokemon: Described, turn: number, teraUsed: boolean): void {
  const who = `${pokemon.name} of ${side}`;
  if (!STATUSES.includes(pokemon.status)) throw new SimulatorError(`${who} has the status ${JSON.stringify(pokemon.status)}`);
  if (pokemon.terastallized !== null) {
    if (!dex.types.get(pokemon.terastallized).exists) throw new SimulatorError(`${who} is Terastallized as ${JSON.stringify(pokemon.terastallized)}, not a type`);
    if (!teraUsed) throw new SimulatorError(`${who} is Terastallized but its side has not used Tera`);
  }
  for (const key of BOOST_KEYS) {
    const stage = pokemon.boosts[key];
    if (!Number.isInteger(stage) || stage < -6 || stage > 6) throw new SimulatorError(`${who} has ${key} stage ${stage}`);
  }
  if (pokemon.lastMove !== null && !dex.moves.get(pokemon.lastMove).exists) {
    throw new SimulatorError(`the format has no move ${JSON.stringify(pokemon.lastMove)} (the last move of ${who})`);
  }
  if (pokemon.lastItem !== '' && !dex.items.get(pokemon.lastItem).exists) {
    throw new SimulatorError(`the format has no item ${JSON.stringify(pokemon.lastItem)} (the last item of ${who})`);
  }
  if (pokemon.effects.length > 0) unsupported(`the effect ${pokemon.effects[0]?.id} on ${who}`);
  if (pokemon.transformedInto !== null) unsupported(`${who} having transformed into ${pokemon.transformedInto}`);
  const species = [pokemon.species, pokemon.exactState?.baseSpecies].filter((name): name is string => name !== undefined);
  for (const name of species) {
    if (!dex.species.get(name).exists) throw new SimulatorError(`the format has no species ${JSON.stringify(name)} (${who})`);
  }
  const moves = isLooking(pokemon) ? pokemon.moves.map((move) => move.id) : pokemon.set.moves;
  if (moves.length < 1 || moves.length > 4) throw new SimulatorError(`${who} has ${moves.length} moves`);
  for (const move of moves) {
    if (!dex.moves.get(move).exists) throw new SimulatorError(`the format has no move ${JSON.stringify(move)} (${who})`);
  }
  if (pokemon.item !== '' && !dex.items.get(pokemon.item).exists) {
    throw new SimulatorError(`the format has no item ${JSON.stringify(pokemon.item)} (${who})`);
  }
  if (!dex.abilities.get(pokemon.ability).exists) {
    throw new SimulatorError(`the format has no ability ${JSON.stringify(pokemon.ability)} (${who})`);
  }
  const { numerator, denominator } = pokemon.hp;
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator < 1 || numerator < 0 || numerator > denominator) {
    throw new SimulatorError(`${who} has HP ${numerator}/${denominator}`);
  }
  if (pokemon.fainted !== (numerator === 0)) {
    throw new SimulatorError(`${who} is ${pokemon.fainted ? '' : 'not '}fainted but has HP ${numerator}/${denominator}`);
  }
  if (pokemon.active) {
    if (pokemon.enteredTurn === null || pokemon.enteredTurn > turn) {
      throw new SimulatorError(`the active ${who} entered on turn ${pokemon.enteredTurn}, at turn ${turn}`);
    }
  }
  if (isLooking(pokemon)) {
    if (!Number.isInteger(pokemon.maxHp) || pokemon.maxHp < 1) throw new SimulatorError(`${who} has maximum HP ${pokemon.maxHp}`);
    if (pokemon.maxHp < numerator && denominator === pokemon.maxHp) throw new SimulatorError(`${who} has more HP than its maximum`);
    for (const move of pokemon.moves) {
      const data = dex.moves.get(move.id);
      const maxpp = data.noPPBoosts ? data.pp : Math.floor((data.pp * 8) / 5);
      if (move.pp !== null && (!Number.isInteger(move.pp) || move.pp < 0 || move.pp > maxpp)) {
        throw new SimulatorError(`${who} has ${move.pp} PP for ${move.id}, which has at most ${maxpp}`);
      }
    }
    for (const key of STAT_KEYS) {
      if (!Number.isInteger(pokemon.stats[key]) || pokemon.stats[key] < 1) throw new SimulatorError(`${who} has ${key} ${pokemon.stats[key]}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Building.

/**
 * The species a Pokémon is packed as. A Terastallized Ogerpon, Terapagos-Stellar or Morpeko-Hangry has a permanent forme
 * the simulator reaches only by Terastallizing, so it is packed as the forme it had before (`battleOnly`) and set to the
 * current one afterwards.
 */
function packedSpecies(dex: Dex, pokemon: Described): string {
  const name = pokemon.exactState?.baseSpecies ?? pokemon.species;
  if (pokemon.terastallized === null) return name;
  const species = dex.species.get(name);
  const teraForme = (species.baseSpecies === 'Ogerpon' && name.endsWith('-Tera')) || name === 'Terapagos-Stellar' || name === 'Morpeko-Hangry';
  if (!teraForme) return name;
  const before = species.battleOnly;
  return typeof before === 'string' ? before : name;
}

function packedSet(dex: Dex, pokemon: Described): SimSet {
  const species = packedSpecies(dex, pokemon);
  if (isLooking(pokemon)) {
    // The spread is replaced in `setPokemon` by one that gives the described stats; a neutral nature keeps that search simple.
    // A Pokémon packed as its forme from before Terastallizing has that forme's ability in its set, which the simulator
    // restores on fainting (battle.js, `formeRegression`); its current ability is assigned afterwards.
    const reverted = species !== (pokemon.exactState?.baseSpecies ?? pokemon.species);
    return {
      name: pokemon.name,
      species,
      item: pokemon.item,
      ability: reverted ? dex.species.get(species).abilities['0'] : pokemon.ability,
      moves: pokemon.moves.map((move) => move.id),
      nature: 'Serious',
      gender: pokemon.gender,
      shiny: pokemon.shiny,
      evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
      level: pokemon.level,
      ...(pokemon.teraType !== null ? { teraType: pokemon.teraType } : {}),
    };
  }
  const { set } = pokemon;
  // The set's own item and ability; the current ones are assigned once the battle exists.
  return {
    name: pokemon.name,
    species,
    item: set.item,
    ability: set.ability,
    moves: [...set.moves],
    nature: set.nature,
    gender: pokemon.gender,
    shiny: pokemon.shiny,
    evs: { ...set.evs },
    ivs: { ...set.ivs },
    level: set.level,
    ...(set.teraType !== null ? { teraType: set.teraType } : {}),
  };
}

function build(description: PositionDescription, ordered: Record<SideId, readonly Described[]>, format: SimFormat): Battle {
  const teams = {} as Record<SideId, string>;
  const dex = ps.Dex.forFormat(format);
  for (const id of SIDE_IDS) teams[id] = ps.Teams.pack(ordered[id].map((pokemon) => packedSet(dex, pokemon)));
  // The battle starts with each side's first Pokémon, the described active one, switched in.
  const battle = unwrap(create({ format: format.id, seed: description.seed, teams }));
  // A format with team preview waits for the leads; the packed first Pokémon are the described active ones.
  if (battle.requestState === 'teampreview') battle.makeChoices('default', 'default');
  const stand = new ps.PRNG(toSimSeed(description.seed));

  wipeStartUp(battle);

  for (const id of SIDE_IDS) {
    const side = battle.getSide(id);
    const team = ordered[id];
    const described = sideOf(description, id);
    // `pokemonLeft` is what the side has left in all. The looking side's team is complete, so it is the Pokémon not
    // fainted; the opposing side lists only those that have appeared, so it is what the description says.
    // `totalFainted` counts down from the team the side began with: six in a random battle, or the looking
    // side's described size when that is not six.
    const unfainted = team.filter((pokemon) => !pokemon.fainted).length;
    const began = id === description.lookingSide ? team.length : FULL_TEAM;
    side.pokemonLeft = id === description.lookingSide ? unfainted : description.opposing.left;
    side.totalFainted = began - side.pokemonLeft;
    team.forEach((pokemon, index) => {
      const simPokemon = side.pokemon[index];
      if (simPokemon === undefined || simPokemon.name !== pokemon.name) {
        throw new SimulatorError(`the rebuilt ${id} Pokémon ${index} is ${simPokemon?.name}, not ${pokemon.name}`);
      }
      setPokemon(battle, simPokemon, pokemon, described.teraUsed, description.turn, stand);
    });
  }
  battle.turn = description.turn;
  disableAndTrap(battle);
  battle.makeRequest('move');
  // Last: every draw made while building (genders, the stand-ins above) is then irrelevant to the next turn.
  reseed(wrap(battle), description.seed);
  return battle;
}

/** Undoes what the new battle's own start did to its leads: switch-in effects, weather, terrain. */
function wipeStartUp(battle: Battle): void {
  for (const side of battle.sides) {
    for (const pokemon of side.pokemon) {
      pokemon.clearVolatile();
      pokemon.abilityState = battle.initEffectState({ id: pokemon.ability, target: pokemon });
    }
    side.sideConditions = {};
    side.slotConditions = [{}];
  }
  battle.field.weather = '';
  battle.field.weatherState = battle.initEffectState({ id: '' });
  battle.field.terrain = '';
  battle.field.terrainState = battle.initEffectState({ id: '' });
  // The format's rules (such as sleepclausemod) are pseudo-weather entries that are not conditions: they stay.
  for (const key of Object.keys(battle.field.pseudoWeather)) {
    if (battle.dex.conditions.get(key).effectType === 'Condition') delete battle.field.pseudoWeather[key];
  }
  battle.queue.clear();
}

function setPokemon(battle: Battle, p: Pokemon, d: Described, teraUsed: boolean, turn: number, stand: Stand): void {
  const exact = d.exactState;
  const dex = battle.dex;

  // Forme. `clearVolatile` has already returned it to its base species. Where the current forme differs it is applied
  // by the simulator's own recompute (`setSpecies`, which runs no log and does not change the maximum HP set at
  // construction), before HP and, on the looking side, before the given stats overwrite what it computes.
  // The details string keeps the base species for a forme that is not permanent (Morpeko-Hangry), as the simulator's does.
  if (isLooking(d)) {
    // The set the simulator recomputes stats from, so that every recompute gives the described stats.
    const spread = findSpread(battle, dex.species.get(d.species), d);
    Object.assign(p.set.evs, spread.evs);
    Object.assign(p.set.ivs, spread.ivs);
  }
  const details = p.getUpdatedDetails();
  if (d.species !== p.species.name) {
    if (p.setSpecies(dex.species.get(d.species), null) === null) {
      throw new SimulatorError(`the simulator refused the forme ${d.species} for ${d.name}`);
    }
  }
  p.details = details;
  // A Terastallized Ogerpon, Terapagos-Stellar or Morpeko-Hangry was packed as its earlier forme: its permanent forme is
  // the current one, and it reverts on fainting (`formeRegression`), as after the simulator's own Terastallization.
  const baseName = exact?.baseSpecies ?? d.species;
  if (d.terastallized !== null && packedSpecies(dex, d) !== baseName) {
    p.baseSpecies = dex.species.get(baseName);
    p.details = p.getUpdatedDetails();
    p.formeRegression = true;
  }
  p.baseAbility = exact !== undefined ? toId(exact.baseAbility) : toId(isLooking(d) ? d.ability : d.set.ability);

  // Stats of the looking side: given, not computed. Never call setSpecies, formeChange or updateMaxHp after this.
  if (isLooking(d)) {
    const stats = { atk: d.stats.atk, def: d.stats.def, spa: d.stats.spa, spd: d.stats.spd, spe: d.stats.spe };
    p.storedStats = { ...stats };
    p.baseStoredStats = { hp: d.maxHp, ...stats };
    p.maxhp = d.maxHp;
    p.baseMaxhp = d.maxHp;
    p.speed = stats.spe;
  }

  // HP. Assigned, never `sethp`, which clamps to 1 and ignores 0.
  const { numerator, denominator } = d.hp;
  if (d.fainted) {
    p.hp = 0;
    p.fainted = true;
    p.faintQueued = false;
  } else if (denominator === p.maxhp) {
    p.hp = numerator;
  } else {
    p.hp = Math.min(p.maxhp, Math.max(1, Math.floor((p.maxhp * numerator) / denominator)));
  }

  // Items, ability and the other described state.
  p.item = toId(d.item);
  p.itemState = battle.initEffectState({ id: p.item, target: p });
  p.lastItem = toId(d.lastItem);
  p.ateBerry = d.ateBerry;
  p.usedItemThisTurn = false;
  p.itemKnockedOff = exact?.itemKnockedOff ?? false;
  p.ability = toId(d.ability);
  p.abilityState = battle.initEffectState({ id: p.ability, target: p });
  if (exact !== undefined) Object.assign(p.abilityState, exact.abilityState);
  p.timesAttacked = exact?.timesAttacked ?? 0;
  // Once-per-battle flags the simulator sets on a Pokémon's first entry or first trigger and never resets, so a Pokémon that
  // has appeared has them (Battle Bond's `bondTriggered` is set by a first knock-out, which the description does not say, so it is not set).
  // `heroMessageDisplayed` is reset to false when Palafin switches out as Zero (abilities.js, Zero to Hero) and set at its next
  // entry, so a benched Hero not yet back has it false. The description cannot carry that: a known gap, named in the decision
  // with Battle Bond's `bondTriggered`. An appeared Hero is given it set.
  p.previouslySwitchedIn = d.appeared ? Math.max(1, p.previouslySwitchedIn) : p.previouslySwitchedIn;
  p.swordBoost = d.appeared && p.baseAbility === 'intrepidsword';
  p.shieldBoost = d.appeared && p.baseAbility === 'dauntlessshield';
  p.syrupTriggered = d.appeared && p.baseAbility === 'supersweetsyrup';
  p.heroMessageDisplayed = d.appeared && p.species.name === 'Palafin-Hero';
  p.boosts = { ...d.boosts };
  p.lastMove = d.lastMove === null ? null : dex.getActiveMove(d.lastMove);
  if (exact !== undefined) p.types = [...exact.types];
  p.apparentType = p.types.join('/');
  p.illusion = null;
  if (exact?.illusion != null) {
    const sameSide: readonly Pokemon[] = battle.getSide(p.side.id).pokemon;
    const shown = sameSide.find((candidate) => candidate.name === exact.illusion);
    if (shown === undefined) throw new SimulatorError(`${d.name} shows as ${exact.illusion}, who is not on its side`);
    p.illusion = shown;
  }

  // Tera. Using it sets `canTerastallize` to null on every Pokémon of the side.
  if (d.terastallized !== null) {
    p.terastallized = d.terastallized;
    p.apparentType = d.terastallized;
    p.knownType = true;
    p.addedType = '';
  } else {
    delete p.terastallized;
  }
  p.canTerastallize = teraUsed ? null : p.teraType;

  // Turns active. A Pokémon that entered on turn E has been through the end of turns E to `turn - 1`.
  p.activeTurns = d.active && d.enteredTurn !== null ? turn - d.enteredTurn : 0;
  p.activeMoveActions = exact?.activeMoveActions ?? p.activeTurns;
  p.newlySwitched = p.activeTurns === 0;

  setMoveSlots(p, d);
  setStatus(battle, p, d, turn, stand);
}

/** Move slots keep the objects `baseMoveSlots` holds, which `moveSlots` shares, as the simulator does. */
const SPREAD_STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
type SpreadStat = (typeof SPREAD_STATS)[number];

/**
 * EVs in the order tried: 85, 84, then 252 down to 0. With IVs tried 31, 0, ... the first candidates are the random-battle
 * spreads 85/31 and 85/0. Where the current forme differs from the base species, the search is among the spreads that give
 * the current forme's stats; if several do and they would disagree on the base forme, the 85/31-or-0 one is taken, else the
 * first found (this order), since the description holds no base-forme stat to tell them apart.
 */
const EV_ORDER = [85, 84, ...Array.from({ length: 253 }, (_, i) => 252 - i).filter((ev) => ev !== 85 && ev !== 84)];
/** IVs in the order tried: 31, 0, then 30 down to 1. */
const IV_ORDER = [31, 0, ...Array.from({ length: 30 }, (_, i) => 30 - i)];

/**
 * A spread (with the neutral nature the set is packed with) whose stats, by the simulator's own formula, are the looking
 * Pokémon's described ones for `species` at its level. Throws when a stat has none. Neutral nature only, so a Pokémon whose
 * stat needs a boosting nature throws (other formats). At low levels several spreads give one stat; the first in the order
 * above is taken, which may differ from the real one (the stat is the same, a later recompute of another forme may not be).
 */
export function findSpread(
  battle: Battle,
  species: ReturnType<Dex['species']['get']>,
  d: Pick<LookingPokemon, 'name' | 'level' | 'maxHp' | 'stats'>,
): { evs: Record<SpreadStat, number>; ivs: Record<SpreadStat, number> } {
  const evs = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
  const ivs = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
  for (const stat of SPREAD_STATS) {
    const want = stat === 'hp' ? d.maxHp : d.stats[stat];
    // A Pokémon with a fixed maximum HP (Shedinja) has no HP to find.
    if (stat === 'hp' && species.maxHP) {
      if (species.maxHP !== want) throw new SimulatorError(`${d.name} has maximum HP ${want}, not its species' ${species.maxHP}`);
      continue;
    }
    let found = false;
    for (const ev of EV_ORDER) {
      for (const iv of IV_ORDER) {
        const set = { level: d.level, nature: 'Serious', evs: { ...evs, [stat]: ev }, ivs: { ...ivs, [stat]: iv } };
        if (battle.statModify(species.baseStats, set as never, stat) === want) {
          evs[stat] = ev;
          ivs[stat] = iv;
          found = true;
          break;
        }
      }
      if (found) break;
    }
    if (!found) throw new SimulatorError(`no spread gives ${d.name} ${stat} ${want} at level ${d.level} as ${species.name}`);
  }
  return { evs, ivs };
}

function setMoveSlots(p: Pokemon, d: Described): void {
  const slots = p.baseMoveSlots;
  const ids = isLooking(d) ? d.moves.map((move) => move.id) : d.set.moves;
  if (slots.length !== ids.length || slots.some((slot, i) => slot.id !== toId(ids[i] ?? ''))) {
    throw new SimulatorError(`${d.name} was built with moves ${slots.map((slot) => slot.id).join(',')}, not ${ids.join(',')}`);
  }
  slots.forEach((slot, i) => {
    const left = Math.max(0, slot.maxpp - (d.moveUses[slot.id] ?? 0));
    // A locked move lists no PP in the request; then it is the maximum less the uses.
    const given = isLooking(d) ? d.moves[i]?.pp ?? null : null;
    slot.pp = given ?? left;
    slot.used = slot.pp < slot.maxpp;
    slot.disabled = false;
    slot.disabledSource = '';
  });
  p.moveSlots = slots.slice();
}

function setStatus(battle: Battle, p: Pokemon, d: Described, turn: number, stand: Stand): void {
  p.status = toId(d.status);
  p.statusState = battle.initEffectState(d.status === '' ? {} : { id: p.status, target: p });
  if (d.status === '') return;
  const exact = d.statusExact;
  const state = p.statusState;
  if (exact?.stage !== undefined) state.stage = exact.stage;
  if (exact?.time !== undefined) state.time = exact.time;
  if (exact?.startTime !== undefined) state.startTime = exact.startTime;

  // Without exact numbers: a bad poison resets when it switches in, so its stage is the number of end-of-turn damages
  // since the later of the turn it began and the turn it came in, which is the turns from then to now (pinned by a test
  // against ground truth). Two things the description cannot show, both off by one: a Toxic Orb poisons at the end of
  // the turn, after that turn's damage, so a holder that was poisoned while out has one less; and a Pokémon that came
  // in after the damage of its turn (a replacement for a fainted one) also has one less, but looks the same as one that
  // switched in during the turn, so the longer count is used. A sleep draws its length as the simulator does
  // (`random(2, 5)`), given that it has lasted k attempts.
  if (d.status === 'tox' && state.stage === undefined) {
    if (d.statusBegan === null) {
      state.stage = 0;
    } else {
      const entered = d.enteredTurn ?? 0;
      const byOrb = toId(d.item) === 'toxicorb' && d.statusBegan >= entered ? 1 : 0;
      state.stage = Math.min(15, Math.max(0, turn - Math.max(d.statusBegan, entered) - byOrb));
    }
  }
  if (d.status === 'slp' && (state.time === undefined || state.startTime === undefined)) {
    // Each attempt takes one off a length of 2 to 4, and it is still asleep, so at most 3 attempts have been made.
    const k = Math.min(3, d.statusBegan === null ? 0 : Math.max(0, turn - d.statusBegan));
    const startTime = stand.random(Math.max(2, k + 1), 5);
    state.startTime = startTime;
    state.time = startTime - k;
  }
}

/** The pass the simulator runs at the end of each turn, which sets disabled moves and trapping from what is in force. */
function disableAndTrap(battle: Battle): void {
  // A turn's end clears these two on every Pokémon, but turn 1's does not run for a new battle, and its start-up
  // Intimidate or Download sets them; past turn 1 the described position has had a turn's end.
  if (battle.turn > 1) {
    for (const side of battle.sides) {
      for (const pokemon of side.pokemon) {
        pokemon.statsLoweredThisTurn = false;
        pokemon.statsRaisedThisTurn = false;
      }
    }
  }
  for (const side of battle.sides) {
    const pokemon = side.active[0];
    if (pokemon === undefined) throw new SimulatorError(`${side.id} has no active Pokémon`);
    pokemon.maybeDisabled = false;
    pokemon.maybeLocked = false;
    for (const slot of pokemon.moveSlots) {
      slot.disabled = false;
      slot.disabledSource = '';
    }
    battle.runEvent('DisableMove', pokemon);
    for (const slot of pokemon.moveSlots) {
      const move = battle.dex.getActiveMove(slot.id);
      battle.singleEvent('DisableMove', move, null, pokemon);
      if (move.flags['cantusetwice'] && pokemon.lastMove?.id === slot.id) pokemon.disableMove(pokemon.lastMove.id);
    }
    pokemon.trapped = pokemon.maybeTrapped = false;
    battle.runEvent('TrapPokemon', pokemon);
    if (!pokemon.knownType || battle.dex.getImmunity('trapped', pokemon)) battle.runEvent('MaybeTrapPokemon', pokemon);
    if (battle.gen > 2) maybeTrappedByFoes(battle, pokemon);
  }
}

/** The end-of-turn pass that lets a foe's possible abilities (Shadow Tag, Arena Trap, Magnet Pull) mark `pokemon` as maybe trapped (battle.js, `endTurn`). */
function maybeTrappedByFoes(battle: Battle, pokemon: Pokemon): void {
  for (const source of pokemon.foes()) {
    const species = (source.illusion || source).species;
    if (!species.abilities) continue;
    for (const abilitySlot in species.abilities) {
      const abilityName = species.abilities[abilitySlot as keyof typeof species.abilities];
      if (abilityName === source.ability) continue;
      const rules = battle.ruleTable;
      if ((rules.has('+hackmons') || !rules.has('obtainableabilities')) && !battle.format.team) continue;
      if (abilitySlot === 'H' && species.unreleasedHidden) continue;
      const ability = battle.dex.abilities.get(abilityName);
      if (rules.has(`-ability:${ability.id}`)) continue;
      if (pokemon.knownType && !battle.dex.getImmunity('trapped', pokemon)) continue;
      battle.singleEvent('FoeMaybeTrapPokemon', ability, {}, pokemon, source);
    }
  }
}
