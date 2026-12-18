import ps from 'pokemon-showdown';
import type { Battle, Pokemon } from 'pokemon-showdown';
import { SIDE_IDS, SimulatorError, toSeed } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import { create, reseed } from './battle.js';
import { requireFormat, simulate, unwrap, wrap } from './handle.js';
import type { SimBattle, SimFormat } from './handle.js';
import type { LookingPokemon, OpposingPokemon, PositionDescription, PositionEffect } from './position.js';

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

// ---------------------------------------------------------------------------------------------------------
// The effects `rebuild` has a rule for. An id outside these lists is refused in validation, so nothing is left out.

const VOLATILE_IDS = [
  'aquaring', 'attract', 'charge', 'choicelock', 'commanded', 'confusion', 'curse', 'destinybond', 'disable', 'dragoncheer', 'embargo',
  'encore', 'flashfire', 'focusenergy', 'gastroacid', 'glaiverush', 'healblock', 'imprison', 'ingrain', 'laserfocus', 'leechseed',
  'lockedmove', 'magnetrise', 'minimize', 'mustrecharge', 'nightmare', 'noretreat', 'octolock', 'partiallytrapped', 'perishsong',
  'protosynthesis', 'quarkdrive', 'saltcure', 'slowstart', 'smackdown', 'stall', 'substitute', 'syrupbomb', 'tarshot', 'taunt',
  'telekinesis', 'throatchop', 'torment', 'trapped', 'truant', 'twoturnmove', 'unburden', 'yawn',
  // The volatile a two-turn move adds for itself while it is charging.
  'bounce', 'dig', 'dive', 'electroshot', 'fly', 'freezeshock', 'geomancy', 'iceburn', 'meteorbeam', 'phantomforce', 'razorwind',
  'shadowforce', 'skullbash', 'skyattack', 'solarbeam', 'solarblade',
] as const;
const SIDE_CONDITION_IDS = [
  'auroraveil', 'lightscreen', 'luckychant', 'mist', 'reflect', 'safeguard', 'spikes', 'stealthrock', 'stickyweb', 'tailwind', 'toxicspikes',
] as const;
const SLOT_CONDITION_IDS = ['futuremove', 'healingwish', 'lunardance', 'revivalblessing', 'wish'] as const;
const WEATHER_IDS = ['hail', 'raindance', 'sandstorm', 'snowscape', 'sunnyday'] as const;
const TERRAIN_IDS = ['electricterrain', 'grassyterrain', 'mistyterrain', 'psychicterrain'] as const;
const FIELD_EFFECT_IDS = ['fairylock', 'gravity', 'iondeluge', 'magicroom', 'mudsport', 'trickroom', 'watersport', 'wonderroom'] as const;

/**
 * Every effect id `rebuild` can set: volatiles, side conditions, slot conditions, weather, terrain and field effects. A
 * description holding any other id makes `rebuild` throw before it builds anything. (Not set, and so refused: Stockpile,
 * Bide, Uproar, Rollout and the other effects whose state the description cannot carry, the primal weathers, and any
 * effect of another format.)
 */
export const REBUILD_EFFECTS: readonly string[] = [
  ...VOLATILE_IDS, ...SIDE_CONDITION_IDS, ...SLOT_CONDITION_IDS, ...WEATHER_IDS, ...TERRAIN_IDS, ...FIELD_EFFECT_IDS,
];

/** Volatiles a foe inflicts: their source is the opposing active Pokémon. */
const FOE_SOURCE: readonly string[] = [
  'attract', 'curse', 'disable', 'embargo', 'encore', 'gastroacid', 'healblock', 'leechseed', 'nightmare', 'octolock', 'partiallytrapped',
  'saltcure', 'smackdown', 'syrupbomb', 'tarshot', 'taunt', 'telekinesis', 'throatchop', 'torment', 'trapped', 'yawn',
];
/** Volatiles whose starter throws or needs an event the new battle does not have: the state is assigned, not started. */
const ASSIGNED: readonly string[] = [
  'attract', 'charge', 'choicelock', 'commanded', 'nightmare', 'octolock', 'protosynthesis', 'quarkdrive', 'smackdown', 'twoturnmove',
  'bounce', 'dig', 'dive', 'electroshot', 'fly', 'freezeshock', 'geomancy', 'iceburn', 'meteorbeam', 'phantomforce', 'razorwind',
  'shadowforce', 'skullbash', 'skyattack', 'solarbeam', 'solarblade',
];
/** Side conditions a foe sets on the side: their source is the opposing active Pokémon. */
const HAZARDS: readonly string[] = ['spikes', 'stealthrock', 'stickyweb', 'toxicspikes'];
/** Volatiles that need the move that set them. */
const NEEDS_MOVE: readonly string[] = ['choicelock', 'disable', 'encore', 'lockedmove', 'twoturnmove'];
/** The volatile a two-turn move holds for itself while it charges, as well as `twoturnmove`. */
const TWO_TURN_OWN: readonly string[] = ['bounce', 'dig', 'dive', 'fly', 'phantomforce', 'shadowforce'];

interface FullLength {
  /** The turns the effect lasts from the turn it starts, as the simulator starts it (turns left at a request = full less the turns since it began). */
  readonly full: number;
  /** What a setter's extending item (Light Clay, Damp/Heat/Smooth/Icy Rock, Terrain Extender) makes it. */
  readonly extended?: number;
  /** The simulator adds a turn when the target has not moved yet, which a description does not show. */
  readonly byOrder?: true;
}
/**
 * Full durations, written out once (decision 0040), read from the simulator's data (`dist/data`: conditions.js, moves.js). A
 * description without `exact` gives only the turn an effect began; the turns left are `full - (turn - began)`. Where the length
 * depends on something the description cannot show (an extending item of a setter that may be gone, move order for Taunt,
 * Encore and Disable) and the plain length would be over while the effect is still in force, the longer one is used (items) or
 * one turn is left (move order); a fixed-length effect that would be over is a description error and throws. Not in the table:
 * Persistent's extra turn, which the description cannot show either.
 */
const FULL_LENGTH: Readonly<Record<string, FullLength>> = {
  hail: { full: 5, extended: 8 }, raindance: { full: 5, extended: 8 }, sandstorm: { full: 5, extended: 8 },
  snowscape: { full: 5, extended: 8 }, sunnyday: { full: 5, extended: 8 },
  electricterrain: { full: 5, extended: 8 }, grassyterrain: { full: 5, extended: 8 },
  mistyterrain: { full: 5, extended: 8 }, psychicterrain: { full: 5, extended: 8 },
  auroraveil: { full: 5, extended: 8 }, lightscreen: { full: 5, extended: 8 }, reflect: { full: 5, extended: 8 },
  luckychant: { full: 5 }, mist: { full: 5 }, safeguard: { full: 5 }, tailwind: { full: 4 },
  fairylock: { full: 2 }, gravity: { full: 5 }, iondeluge: { full: 1 }, magicroom: { full: 5 }, mudsport: { full: 5 },
  trickroom: { full: 5 }, watersport: { full: 5 }, wonderroom: { full: 5 },
  disable: { full: 5, byOrder: true }, embargo: { full: 5 }, encore: { full: 3, byOrder: true },
  // Gen 9 random battles give Heal Block through Psychic Noise (2 turns); the Heal Block move itself lasts 5.
  healblock: { full: 2 }, laserfocus: { full: 2 }, magnetrise: { full: 5 }, mustrecharge: { full: 2 }, partiallytrapped: { full: 5 },
  perishsong: { full: 4 }, syrupbomb: { full: 4 }, taunt: { full: 3, byOrder: true }, telekinesis: { full: 3 },
  throatchop: { full: 2 }, yawn: { full: 2 },
};

/**
 * Builds a new singles battle at the described position: the teams, then each Pokémon's state. A description it cannot
 * build, and a state it does not know how to set, throw SimulatorError; it never returns a battle with part of the
 * description left out. It reads nothing but its argument.
 *
 * Choices where the description is silent (decision 0040 lists them):
 * - Opposing HP is `numerator` when `denominator` is the rebuilt Pokémon's maximum HP, else
 *   the middle of the integers in ((numerator-1)*maxHp/denominator, numerator*maxHp/denominator] (the display shows
 *   ceil(100*hp/maxhp), so the shown percent bounds hp from both sides; at least 1; supersedes the earlier top-of-range
 *   floor(maxHp * numerator / denominator)); a fainted Pokémon has 0. The looking side's maximum HP is given.
 * - Without `statusExact`, a bad poison's stage is the number of turns since the later of `statusBegan` and
 *   `enteredTurn` (0 when `statusBegan` is null); a sleep's length is drawn from a generator started at a fixed offset of
 *   `description.seed`, conditional on the tries to move made so far: `statusAttempts` where given, else the turns slept
 *   (0 when `statusBegan` is null). A sleep with `statusSource` `rest` has length 3.
 * - `totalFainted` is the team's size minus what it has left: six for the opposing side, the described team's size for the looking side.
 *   Supreme Overlord's count is not taken from it (the simulator counts once, when the Pokémon comes in): it is `fallen`, or none.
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

/** A turn number the description gives (`began`, `statusBegan`, `enteredTurn`) is a whole turn from 0 to the current turn, or null. */
function checkTurnNumber(value: number | null, turn: number, what: string): void {
  if (value !== null && (!Number.isInteger(value) || value < 0 || value > turn)) {
    throw new SimulatorError(`${what} is ${value}; it is a whole turn from 0 to the current turn ${turn}`);
  }
}

function checkEffects(effects: readonly PositionEffect[], allowed: readonly string[], what: string, turn: number, where?: string): void {
  if (new Set(effects.map((effect) => effect.id)).size !== effects.length) {
    unsupported(`${what} listed twice${where === undefined ? '' : ` on ${where}`}`);
  }
  for (const effect of effects) {
    checkTurnNumber(effect.began, turn, `the turn ${what} ${effect.id}${where === undefined ? '' : ` on ${where}`} began`);
    if (!allowed.includes(effect.id) || !REBUILD_EFFECTS.includes(effect.id)) {
      unsupported(`${what} ${effect.id}${where === undefined ? '' : ` on ${where}`}`);
    }
  }
}

function validate(description: PositionDescription, format: SimFormat): Record<SideId, readonly Described[]> {
  const dex = ps.Dex.forFormat(format);
  if (!SIDE_IDS.includes(description.lookingSide)) {
    throw new SimulatorError(`the looking side is ${JSON.stringify(description.lookingSide)}, not p1 or p2`);
  }
  if (!Number.isInteger(description.turn) || description.turn < 1) {
    throw new SimulatorError(`the turn is ${description.turn}; a move request needs a whole turn from 1`);
  }
  if (description.weather !== null) checkEffects([description.weather], WEATHER_IDS, 'weather', description.turn);
  if (description.terrain !== null) checkEffects([description.terrain], TERRAIN_IDS, 'terrain', description.turn);
  checkEffects(description.field, FIELD_EFFECT_IDS, 'the field effect', description.turn);

  const ordered = {} as Record<SideId, readonly Described[]>;
  for (const id of SIDE_IDS) {
    const side = sideOf(description, id);
    checkEffects(side.conditions, SIDE_CONDITION_IDS, 'the side condition', description.turn, id);
    checkEffects(side.slotConditions, SLOT_CONDITION_IDS, 'the slot condition', description.turn, id);
    for (const effect of side.conditions) {
      const layers = effect.layers ?? effect.exact?.layers;
      const most = effect.id === 'spikes' ? 3 : effect.id === 'toxicspikes' ? 2 : 1;
      if (layers !== undefined && (!Number.isInteger(layers) || layers < 1 || layers > most)) {
        throw new SimulatorError(`${effect.id} on ${id} has ${layers} layers; it has from 1 to ${most}`);
      }
    }
    for (const effect of side.slotConditions) {
      if (effect.id === 'futuremove' && !dex.moves.get(effect.move ?? effect.exact?.move ?? '').exists) {
        throw new SimulatorError(`the delayed move on ${id} names no move`);
      }
    }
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
  for (const id of SIDE_IDS) {
    const foes = ordered[id === 'p1' ? 'p2' : 'p1'];
    for (const pokemon of ordered[id]) {
      if (pokemon.transformedInto !== null && findTransformTarget(foes, pokemon.transformedInto) === undefined) {
        throw new SimulatorError(`${pokemon.name} of ${id} has transformed into ${pokemon.transformedInto}, which is not on the other side`);
      }
    }
  }
  const opposing = description.opposing;
  const unfainted =opposing.team.filter((pokemon) => !pokemon.fainted).length;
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
  if (pokemon.transformedInto !== null && pokemon.baseSpecies == null) throw new SimulatorError(`${who} has transformed into ${pokemon.transformedInto} but has no base species`);
  if (pokemon.illusion != null && pokemon.illusion === pokemon.name) throw new SimulatorError(`${who} shows as itself`);
  if (!pokemon.active && pokemon.transformedInto !== null) throw new SimulatorError(`${who} is not active but has transformed into ${pokemon.transformedInto}`);
  if (!pokemon.active && pokemon.effects.length > 0) throw new SimulatorError(`${who} is not active but has the effect ${pokemon.effects[0]?.id}`);
  checkEffects(pokemon.effects, VOLATILE_IDS, 'the effect', turn, who);
  if (pokemon.fallen !== undefined) {
    if (!Number.isInteger(pokemon.fallen) || pokemon.fallen < 1 || pokemon.fallen > 5) throw new SimulatorError(`${who} has fallen ${pokemon.fallen}; it is from 1 to 5`);
    if (!pokemon.active) throw new SimulatorError(`${who} is not active but has fallen ${pokemon.fallen}`);
    if (toId(pokemon.ability) !== 'supremeoverlord') throw new SimulatorError(`${who} has fallen ${pokemon.fallen} but its ability is ${pokemon.ability}`);
  }
  checkTurnNumber(pokemon.statusBegan, turn, `the turn the status of ${who} began`);
  if (pokemon.statusAttempts !== undefined && (!Number.isInteger(pokemon.statusAttempts) || pokemon.statusAttempts < 0)) {
    throw new SimulatorError(`${who} has tried to move ${pokemon.statusAttempts} times while asleep`);
  }
  for (const type of pokemon.types ?? []) {
    // '???' is the type Burn Up and Double Shock leave in place of the one they remove; the dex has no entry for it.
    if (type !== '???' && !dex.types.get(type).exists) throw new SimulatorError(`the format has no type ${JSON.stringify(type)} (${who})`);
  }
  checkTurnNumber(pokemon.enteredTurn, turn, `the turn ${who} entered`);
  for (const effect of pokemon.effects) {
    const move = effect.move ?? effect.exact?.move;
    if (NEEDS_MOVE.includes(effect.id) && !dex.moves.get(move ?? '').exists) throw new SimulatorError(`${effect.id} on ${who} names no move`);
    if (effect.id === 'partiallytrapped' && !dex.moves.get(effect.exact?.source ?? move ?? '').exists) {
      throw new SimulatorError(`partiallytrapped on ${who} names no trapping move`);
    }
  }
  const species = [pokemon.species, pokemon.baseSpecies].filter((name): name is string => name !== undefined);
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
  const name = pokemon.baseSpecies ?? pokemon.species;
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
    const reverted = species !== (pokemon.baseSpecies ?? pokemon.species);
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
  // The stand-ins for lengths a player cannot see come from a generator of their own, started from the seed moved by a fixed
  // offset, so they are not the next turn's first rolls (the battle is reseeded at the end).
  const [w, x, y, z] = toSeed(description.seed).map((word, i) => (word + 0x9e37 * (i + 1)) & 0xffff);
  const stand = new ps.PRNG(`${w},${x},${y},${z}`);

  wipeStartUp(battle);

  for (const id of SIDE_IDS) {
    const side = battle.getSide(id);
    const team = ordered[id];
    const described = sideOf(description, id);
    // `pokemonLeft` is what the side has left in all. The looking side's team is complete, so it is the Pokémon not
    // fainted; the opposing side lists only those that have appeared, so it is what the description says.
    // `totalFainted` is the described count where given: a Pokémon revived by Revival Blessing is no longer fainted but
    // stays counted, and Supreme Overlord reads it (T01-5). Otherwise it counts down from the team the side began
    // with: six in a random battle, or the looking side's described size when that is not six.
    const unfainted = team.filter((pokemon) => !pokemon.fainted).length;
    const began = id === description.lookingSide ? team.length : FULL_TEAM;
    side.pokemonLeft = id === description.lookingSide ? unfainted : description.opposing.left;
    // The fallback counts an opposing Pokémon not yet seen in a side of fewer than six as fainted; the described ones that
    // have fainted are the only sure lower bound for a given count.
    const given = described.totalFainted;
    const listedFainted = team.length - unfainted;
    if (given !== undefined && (!Number.isInteger(given) || given < listedFainted)) {
      throw new SimulatorError(`${id} has fainted ${given} times in all, but lists ${listedFainted} fainted`);
    }
    side.totalFainted = given ?? began - side.pokemonLeft;
    team.forEach((pokemon, index) => {
      const simPokemon = side.pokemon[index];
      if (simPokemon === undefined || simPokemon.name !== pokemon.name) {
        throw new SimulatorError(`the rebuilt ${id} Pokémon ${index} is ${simPokemon?.name}, not ${pokemon.name}`);
      }
      setPokemon(battle, simPokemon, pokemon, described.teraUsed, description.turn, stand);
    });
  }
  battle.turn = description.turn;
  applyEffects(battle, description, ordered, stand);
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
  // A transformed Pokémon's own species is its base one; the copied species is set by Transform afterwards.
  const ownSpecies = d.transformedInto === null ? d.species : d.baseSpecies ?? d.species;

  // Forme. `clearVolatile` has already returned it to its base species. Where the current forme differs it is applied
  // by the simulator's own recompute (`setSpecies`, which runs no log and does not change the maximum HP set at
  // construction), before HP and, on the looking side, before the given stats overwrite what it computes.
  // The details string keeps the base species for a forme that is not permanent (Morpeko-Hangry), as the simulator's does.
  if (isLooking(d)) {
    // The set the simulator recomputes stats from, so that every recompute gives the described stats.
    const spread = findSpread(battle, dex.species.get(ownSpecies), d);
    Object.assign(p.set.evs, spread.evs);
    Object.assign(p.set.ivs, spread.ivs);
  }
  const details = p.getUpdatedDetails();
  if (ownSpecies !== p.species.name) {
    if (p.setSpecies(dex.species.get(ownSpecies), null) === null) {
      throw new SimulatorError(`the simulator refused the forme ${d.species} for ${d.name}`);
    }
  }
  p.details = details;
  // A Terastallized Ogerpon, Terapagos-Stellar or Morpeko-Hangry was packed as its earlier forme: its permanent forme is
  // the current one, and it reverts on fainting (`formeRegression`), as after the simulator's own Terastallization.
  const baseName = d.baseSpecies ?? d.species;
  if (d.terastallized !== null && packedSpecies(dex, d) !== baseName) {
    p.baseSpecies = dex.species.get(baseName);
    p.details = p.getUpdatedDetails();
    p.formeRegression = true;
    // The simulator's permanent forme change recomputes the maximum HP (`updateMaxHp`); `setSpecies` above does not, so
    // the maximum was the packed forme's (Terapagos-Stellar has 160 base HP, Terapagos-Terastal 95). Computed here rather
    // than by `updateMaxHp`, which also writes a heal line to the log. The looking side's is given below. T01-2.
    if (!isLooking(d)) {
      p.baseMaxhp = battle.statModify(p.species.baseStats, p.set, 'hp');
      p.maxhp = p.baseMaxhp;
    }
  }
  p.baseAbility = toId(d.baseAbility ?? (isLooking(d) ? d.ability : d.set.ability));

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
    // The shown percent is ceil(100 * hp / maxhp) (99 at most while hp < maxhp), so a shown p/D means hp lies in
    // ((p-1)*M/D, p*M/D]. The top shown value below full (99 of 100) also covers everything up to M-1, because the
    // display caps it there (299 of 300 would round up to 100 and is shown as 99). Take the middle of the integers in
    // that range.
    const hi = numerator === denominator
      ? p.maxhp
      : numerator === denominator - 1
        ? p.maxhp - 1
        : Math.min(p.maxhp - 1, Math.floor((p.maxhp * numerator) / denominator));
    // A full display (100/100) is only shown at full HP, so that range is just the maximum.
    const lo = numerator === denominator ? hi : Math.max(1, Math.floor((p.maxhp * (numerator - 1)) / denominator) + 1);
    p.hp = Math.max(1, lo > hi ? hi : Math.floor((lo + hi) / 2));
  }

  // Items, ability and the other described state.
  p.item = toId(d.item);
  p.itemState = battle.initEffectState({ id: p.item, target: p });
  p.lastItem = toId(d.lastItem);
  p.ateBerry = d.ateBerry;
  p.usedItemThisTurn = false;
  p.itemKnockedOff = exact?.itemKnockedOff ?? false;
  setAbility(battle, p, d);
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
  if (d.types !== undefined) p.types = [...d.types];
  p.apparentType = p.types.join('/');
  p.illusion = null;
  if (d.illusion != null) {
    const sameSide: readonly Pokemon[] = battle.getSide(p.side.id).pokemon;
    const shown = sameSide.find((candidate) => candidate.name === d.illusion);
    if (shown === undefined) throw new SimulatorError(`${d.name} shows as ${d.illusion}, who is not on its side`);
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
  // Without the exact count (decision 0040 makes it exact-only), assume one move per turn already finished: the simulator
  // adds to `activeTurns` at the start of each turn but to `activeMoveActions` only when it moves, so at a decision the
  // count is at most `activeTurns - 1`. Taking `activeTurns` made a lead's turn-one Fake Out fail (T01-1).
  p.activeMoveActions = exact?.activeMoveActions ?? Math.max(0, p.activeTurns - 1);
  p.newlySwitched = p.activeTurns === 0;

  setMoveSlots(p, d);
  setStatus(battle, p, d, turn, stand);
}

function setAbility(battle: Battle, p: Pokemon, d: Described): void {
  p.ability = toId(d.ability);
  p.abilityState = battle.initEffectState({ id: p.ability, target: p });
  // Supreme Overlord counts the fainted when it comes in, and keeps the count: the description gives it.
  if (d.fallen !== undefined) p.abilityState['fallen'] = d.fallen;
  if (d.exactState !== undefined) Object.assign(p.abilityState, d.exactState.abilityState);
}

/** Move slots keep the objects `baseMoveSlots` holds, which `moveSlots` shares, as the simulator does. */
const SPREAD_STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
type SpreadStat = (typeof SPREAD_STATS)[number];

/**
 * EVs in the order tried: 85, 84, 0, then 252 down to 1. With IVs tried 31, 0, ... the first candidates are the random-battle
 * spreads 85/31 and 85/0, and 0/0 (an Attack no move uses) comes before 252: tried last, it cost about 8,000 tries a rebuild of
 * a special attacker and found a higher EV that gives the same stat. Where the current forme differs from the base species, the search is among the spreads that give
 * the current forme's stats; if several do and they would disagree on the base forme, the 85/31-or-0 one is taken, else the
 * first found (this order), since the description holds no base-forme stat to tell them apart.
 */
const EV_ORDER = [85, 84, 0, ...Array.from({ length: 252 }, (_, i) => 252 - i).filter((ev) => ev !== 85 && ev !== 84)];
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
  // A Rest's sleep has the sleeper as its source (moves.js, rest `onHit`, `setStatus('slp', source)`), and Sleep Clause
  // skips a sleeper whose source is its ally (rulesets.js, sleepclausemod `onSetStatus`). Any other status is left without
  // one, which Sleep Clause counts as a foe's doing, as it was. T01-4.
  const ownRest = d.status === 'slp' && d.statusSource === 'rest';
  p.statusState = battle.initEffectState(d.status === '' ? {} : { id: p.status, target: p, ...(ownRest && { source: p }) });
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
    // Each attempt to move while asleep (`onBeforeMove`: the `cant|slp` line, Sleep Talk's turns too) takes one off `time`, two
    // for an Early Bird holder, and the sleeper wakes when `time` reaches 0; so it is still asleep with `time` of 1 or more.
    // `statusAttempts` is the count of attempts where the description has it. Otherwise only a lower bound is known: the sleeper
    // tries once on each turn it is in play, so the turns from the later of the turn after it fell asleep and the turn after it came in
    // to now are tries certainly made if it is in play now (`enteredTurn` is the last time it came in, so a benched one has made
    // none that are certain), and the tries assumed are those, at most the most a sleeper
    // can still be asleep after (2 for Rest, whose length is 3; 3 otherwise, the longest draw being 4). The description says it
    // is still asleep, so turns past that are turns it did not try (a recharge turn ends before the sleep check, and so on):
    // the tries are capped, and nothing is refused. Only given `statusAttempts` too large are refused (below).
    const step = toId(d.ability) === 'earlybird' ? 2 : 1;
    const rested = d.statusSource === 'rest';
    const stillAsleepAfter = rested ? 2 : 3;
    const certain = d.statusBegan === null || !d.active ? 0 : Math.max(0, turn - Math.max(d.statusBegan + 1, (d.enteredTurn ?? 0) + 1));
    const lost = d.statusAttempts !== undefined ? step * d.statusAttempts : Math.min(stillAsleepAfter, step * certain);
    // Rest sets the length to exactly 3 (moves.js, rest `onHit`); any other sleep draws `random(2, 5)`.
    const startTime = d.statusSource === 'rest' ? 3 : lost >= 4 ? 4 : stand.random(Math.max(2, lost + 1), 5);
    const time = startTime - lost;
    if (time < 1) throw new SimulatorError(`${d.name} has tried to move ${d.statusAttempts ?? 'an unknown number of'} times while asleep, so it would have woken`);
    state.startTime = startTime;
    state.time = time;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Effects.

type EffectState = Pokemon['volatiles'][string];
const otherSide = (id: SideId): SideId => (id === 'p1' ? 'p2' : 'p1');

/** The Pokémon a Transform copied: the other side's, whose current or base species is `name`, the active one first. */
function findTransformTarget<T extends Described>(foes: readonly T[], name: string): T | undefined {
  const matches = (pokemon: Described) => pokemon.species === name || pokemon.baseSpecies === name;
  return foes.find((pokemon) => pokemon.active && matches(pokemon)) ?? foes.find(matches);
}

/** A draw from the stand-in generator; `random(from, to)` needs from < to, and a count already past the range has only its last turn left. */
function draw(stand: Stand, from: number, to: number): number {
  return from >= to ? from : stand.random(from, to);
}

/** The turns an effect has been through: 0 when the turn it began is not known. */
function elapsed(effect: PositionEffect, turn: number): number {
  return effect.began === null ? 0 : turn - effect.began;
}

const NUMBERS = ['time', 'startTime', 'stage', 'trueDuration', 'counter', 'hp', 'bestStat'] as const;

/** Overwrites what the starter wrote with the numbers the description gives. */
function overwrite(state: EffectState, effect: PositionEffect): void {
  const exact = effect.exact;
  for (const key of NUMBERS) {
    const value = exact?.[key];
    if (value !== undefined) state[key] = value;
  }
  const layers = effect.layers ?? exact?.layers;
  if (layers !== undefined) state['layers'] = layers;
  const move = effect.move ?? exact?.move;
  if (move !== undefined) state['move'] = move;
}

/**
 * The turns left of an effect: `exact.duration`; else, with the turn it began known, its full length from the table less the
 * turns since; else the full length; an effect not in the table keeps the starter's own.
 */
function settleDuration(state: EffectState, effect: PositionEffect, turn: number, where: string): void {
  if (effect.exact?.duration !== undefined) {
    state['duration'] = effect.exact.duration;
    return;
  }
  // A charging move is always at its second turn at a request: its volatiles hold 1 (as a rampage and Protect's counter do).
  if (effect.id === 'twoturnmove' || TWO_TURN_OWN.includes(effect.id)) {
    state['duration'] = 1;
    return;
  }
  const length = FULL_LENGTH[effect.id];
  if (length === undefined) return;
  if (effect.began === null) {
    state['duration'] = length.full;
    return;
  }
  const k = turn - effect.began;
  let left = length.full - k;
  if (left < 1 && length.extended !== undefined) left = length.extended - k;
  if (left < 1 && length.byOrder) left = 1;
  if (left < 1) throw new SimulatorError(`${effect.id} ${where} began on turn ${effect.began} and lasts ${length.full} turns; it would be over by turn ${turn}`);
  state['duration'] = left;
}

function inOrder(effects: readonly PositionEffect[]): PositionEffect[] {
  return effects
    .map((effect, index) => ({ effect, index }))
    .sort((a, b) => {
      const x = a.effect.exact?.order;
      const y = b.effect.exact?.order;
      return x !== undefined && y !== undefined && x !== y ? x - y : a.index - b.index;
    })
    .map(({ effect }) => effect);
}

function applyEffects(battle: Battle, description: PositionDescription, ordered: Record<SideId, readonly Described[]>, stand: Stand): void {
  const turn = description.turn;
  const actives = {} as Record<SideId, Pokemon>;
  for (const id of SIDE_IDS) {
    const active = battle.getSide(id).active[0];
    if (active === undefined) throw new SimulatorError(`${id} has no active Pokémon`);
    actives[id] = active;
  }
  const named = (id: SideId, name: string): Pokemon | undefined => battle.getSide(id).pokemon.find((pokemon) => pokemon.name === name);

  // Transform first: it copies stats, moves, types, boosts and ability, which the description then overwrites.
  for (const id of SIDE_IDS) {
    for (const d of ordered[id]) {
      if (d.transformedInto === null) continue;
      const target = findTransformTarget(ordered[otherSide(id)], d.transformedInto);
      const simTarget = target === undefined ? undefined : named(otherSide(id), target.name);
      const p = named(id, d.name);
      if (simTarget === undefined || p === undefined) throw new SimulatorError(`${d.name} of ${id} has transformed into ${d.transformedInto}, who is not on the other side`);
      applyTransform(battle, p, d, simTarget);
    }
  }

  // Weather, terrain and the field's effects: the looking side's active Pokémon is the source.
  const source = actives[description.lookingSide];
  // These are assigned, not started: starting one fires the change events (WeatherChange, TerrainChange, SideConditionStart),
  // whose listeners change state the description has already set (Ice Face in snow, Wind Power under Tailwind). Their start
  // handlers do nothing else that matters here (they log, and Spikes and Toxic Spikes set layers, which the description gives).
  const weather = description.weather;
  if (weather !== null) {
    battle.field.weather = weather.id;
    battle.field.weatherState = battle.initEffectState({ id: weather.id, source, sourceSlot: source.getSlot(), target: battle.field });
    settleDuration(battle.field.weatherState, weather, turn, 'in force');
  }
  const terrain = description.terrain;
  if (terrain !== null) {
    battle.field.terrain = terrain.id;
    battle.field.terrainState = battle.initEffectState({ id: terrain.id, source, sourceSlot: source.getSlot(), target: battle.field });
    settleDuration(battle.field.terrainState, terrain, turn, 'in force');
  }
  for (const effect of inOrder(description.field)) {
    const state = battle.initEffectState({ id: effect.id, source, sourceSlot: source.getSlot() });
    battle.field.pseudoWeather[effect.id] = state;
    settleDuration(state, effect, turn, 'in force');
  }

  for (const id of SIDE_IDS) {
    const side = battle.getSide(id);
    const described = sideOf(description, id);
    const mine = actives[id];
    const foe = actives[otherSide(id)];
    for (const effect of inOrder(described.conditions)) {
      const setter = HAZARDS.includes(effect.id) ? foe : mine;
      const state = battle.initEffectState({ id: effect.id, target: side, source: setter, sourceSlot: setter.getSlot() });
      side.sideConditions[effect.id] = state;
      // Spikes and Toxic Spikes start with one layer; the description gives more.
      if (effect.id === 'spikes' || effect.id === 'toxicspikes') state['layers'] = 1;
      overwrite(state, effect);
      settleDuration(state, effect, turn, `on ${id}`);
    }
    for (const effect of inOrder(described.slotConditions)) setSlotCondition(battle, side, effect, description, actives, named);
  }

  for (const id of SIDE_IDS) {
    const p = actives[id];
    const d = ordered[id][0];
    if (d === undefined) throw new SimulatorError(`${id} lists no Pokémon`);
    for (const effect of inOrder(d.effects)) setVolatile(battle, p, d, actives[otherSide(id)], effect, turn, stand);
    // Starting an effect can change boosts (and Transform copies them); the described ones win.
    p.boosts = { ...d.boosts };
  }
  verifyActives(actives, ordered);
}

/** After every effect is set, each active Pokémon has the species, volatiles and (where the description gives them) types it was described with. */
function verifyActives(actives: Record<SideId, Pokemon>, ordered: Record<SideId, readonly Described[]>): void {
  for (const id of SIDE_IDS) {
    const p = actives[id];
    const d = ordered[id][0];
    if (d === undefined) throw new SimulatorError(`${id} lists no Pokémon`);
    if (p.species.name !== d.species) throw new SimulatorError(`${d.name} of ${id} was rebuilt as ${p.species.name}, not ${d.species}`);
    // A two-turn move's own volatile is added to a description that lacks it (setVolatile).
    const wanted = new Set(d.effects.map((effect) => effect.id));
    const twoTurn = d.effects.find((effect) => effect.id === 'twoturnmove');
    const own = toId(twoTurn?.move ?? twoTurn?.exact?.move ?? '');
    if (TWO_TURN_OWN.includes(own)) wanted.add(own);
    // The trapper of a trapped foe holds the linked `trapper` volatile (setVolatile).
    if (ordered[otherSide(id)][0]?.effects.some((effect) => effect.id === 'trapped')) wanted.add('trapper');
    const have = Object.keys(p.volatiles).sort();
    const missing = [...wanted].filter((volatile) => !have.includes(volatile));
    const extra = have.filter((volatile) => !wanted.has(volatile));
    if (missing.length > 0 || extra.length > 0) {
      throw new SimulatorError(`${d.name} of ${id} was rebuilt with the volatiles ${have.join(',')}, not ${[...wanted].sort().join(',')}`);
    }
    if (d.types !== undefined && p.types.join('/') !== d.types.join('/')) {
      throw new SimulatorError(`${d.name} of ${id} was rebuilt as ${p.types.join('/')}, not ${d.types.join('/')}`);
    }
  }
}

function applyTransform(battle: Battle, p: Pokemon, d: Described, target: Pokemon): void {
  // Transform sets the copied ability and starts it unless it equals the one it replaces (pokemon.js, setAbility with
  // `isTransform`); a start event here would act on the new battle's state, so the ability is the target's already.
  p.ability = target.ability;
  if (!p.transformInto(target)) {
    // The simulator refuses a fainted target, a target with a Substitute or an Illusion: assign what it would have copied.
    p.species = target.species;
    p.transformed = true;
    p.weighthg = target.weighthg;
    p.setType(target.getTypes(true, true), true);
    p.storedStats = { ...target.storedStats };
    p.moveSlots = target.moveSlots.map((slot) => {
      const pp = Math.min(5, battle.dex.moves.get(slot.id).pp);
      return { ...slot, pp, maxpp: pp, used: false, disabled: false, virtual: true };
    });
  }
  // The copied slots follow the target's set, which on the other side is a sample in its own move order. The looking side's
  // request lists the copied moves in their real slots, and a row's slot indexes that list, so the slots follow it; a move
  // the sample lacks gets the slot Transform would have made (pokemon.js `transformInto`). T01-3.
  if (isLooking(d)) {
    const copied = p.moveSlots;
    p.moveSlots = d.moves.map(({ id }) => {
      const slot = copied.find((s) => s.id === id);
      if (slot !== undefined) return slot;
      const move = battle.dex.moves.get(id);
      if (!move.exists) throw new SimulatorError(`${d.name} has the copied move ${id}, which the simulator does not know`);
      const pp = Math.min(5, move.pp);
      return { move: move.name, id: move.id, pp, maxpp: pp, target: move.target, disabled: false, used: false, virtual: true };
    });
  }
  const exact = d.exactState;
  if (exact !== undefined) {
    p.storedStats = { atk: exact.stats.atk, def: exact.stats.def, spa: exact.stats.spa, spd: exact.stats.spd, spe: exact.stats.spe };
  }
  if (d.types !== undefined) p.types = [...d.types];
  // The end of a turn compares the types with `apparentType` and prints a silent typechange when they differ; a Pokémon that
  // transformed on an earlier turn has had that printed already, so its apparent type is the copied one.
  if (!p.terastallized) p.apparentType = p.types.join('/');
  setAbility(battle, p, d);
  // Transform copies the target's `timesAttacked`; the described Pokémon's own count wins where it is given.
  if (exact?.timesAttacked !== undefined) p.timesAttacked = exact.timesAttacked;
  for (const slot of p.moveSlots) {
    slot.pp = Math.max(0, slot.maxpp - (d.moveUses[slot.id] ?? 0));
    slot.used = slot.pp < slot.maxpp;
    slot.disabled = false;
    slot.disabledSource = '';
  }
}

function setSlotCondition(
  battle: Battle,
  side: ReturnType<Battle['getSide']>,
  effect: PositionEffect,
  description: PositionDescription,
  actives: Record<SideId, Pokemon>,
  named: (id: SideId, name: string) => Pokemon | undefined,
): void {
  const turn = description.turn;
  const sideId = side.id as SideId;
  const foeId = otherSide(sideId);
  const by = effect.exact?.by;
  const delayed = effect.id === 'futuremove';
  // A wish is the side's own Pokémon; a delayed move was used by the opposing side's.
  const userSide = delayed ? foeId : sideId;
  const user = by === undefined ? actives[userSide] : named(userSide, by);
  if (user === undefined) throw new SimulatorError(`${effect.id} on ${side.id} was set by ${by}, who is not on the ${delayed ? 'other' : 'same'} side`);
  if (!side.addSlotCondition(actives[sideId], effect.id, user)) throw new SimulatorError(`the simulator refused the slot condition ${effect.id} on ${side.id}`);
  const state = side.slotConditions[0]?.[effect.id];
  if (state === undefined) throw new SimulatorError(`the slot condition ${effect.id} on ${side.id} was not set`);
  const exact = effect.exact;
  if (effect.id === 'wish') {
    settleDuration(state, effect, turn, `on ${side.id}`);
    // Wish has no duration: it heals at the end of the first turn after the one it was used on (`startingTurn`). The starter
    // wrote the current turn; a wish is pending at a request only when it was used the turn before, unless `began` says otherwise.
    if (typeof state['startingTurn'] === 'number') state['startingTurn'] -= effect.began === null ? 1 : Math.max(1, turn - effect.began);
    if (exact?.hp !== undefined) state['hp'] = exact.hp;
    // The wisher may be fainted or benched: the Pokémon healed is the one in the slot, which is the active one.
    state['sourceSlot'] = actives[sideId].getSlot();
  } else if (delayed) {
    const move = effect.move ?? exact?.move;
    const dexMove = battle.dex.moves.get(move ?? '');
    // The simulator's start (futuremove, conditions.js) has no duration and sets endingTurn to the turn after the one it was used on; the
    // starter wrote it from the turn of the rebuild, so it is set from `began`. `moveData` is what the move's own onTry stores:
    // the dex fields, but Future Sight's `ignoreImmunity` is false there (moves.js) where the move's own is true.
    const endingTurn = exact?.endingTurn ?? (effect.began === null ? undefined : effect.began + 1);
    if (endingTurn === undefined) throw new SimulatorError(`${dexMove.name} on ${side.id} has neither exact numbers nor the turn it began`);
    // It hits at the end of the turn after `endingTurn` (the removal waits until the turn count, which is one less than the turn, reaches it).
    if (endingTurn + 1 < turn) throw new SimulatorError(`${dexMove.name} on ${side.id} was due at the end of turn ${endingTurn + 1}, before turn ${turn}`);
    delete state['duration'];
    Object.assign(state, {
      move: dexMove.id,
      source: user,
      endingTurn,
      moveData: {
        id: dexMove.id,
        name: dexMove.name,
        accuracy: dexMove.accuracy,
        basePower: dexMove.basePower,
        category: dexMove.category,
        priority: dexMove.priority,
        flags: { ...dexMove.flags },
        ...(dexMove.ignoreImmunity !== undefined ? { ignoreImmunity: dexMove.id === 'futuresight' ? false : dexMove.ignoreImmunity } : {}),
        effectType: 'Move',
        type: dexMove.type,
      },
    });
  } else {
    settleDuration(state, effect, turn, `on ${side.id}`);
  }
}

function setVolatile(battle: Battle, p: Pokemon, d: Described, foe: Pokemon, effect: PositionEffect, turn: number, stand: Stand): void {
  const dex = battle.dex;
  const id = effect.id;
  const exact = effect.exact;
  const move = effect.move ?? exact?.move;
  const k = elapsed(effect, turn);
  // The move a volatile is tied to as its source effect: the trapping move, the rampage, or the move of the same id.
  const effectId = id === 'partiallytrapped' ? exact?.source ?? move : id === 'lockedmove' ? move : id === 'healblock' ? 'psychicnoise' : id;
  const sourceMove = effectId === undefined ? undefined : dex.moves.get(effectId);
  const sourceEffect = sourceMove?.exists ? sourceMove : null;
  const source = FOE_SOURCE.includes(id) ? foe : p;

  // Mean Look, Block and the like link the two: the trapper holds `trapper`, and the trap ends when it leaves (as in the moves' data).
  if (!ASSIGNED.includes(id)) p.addVolatile(id, source, sourceEffect, id === 'trapped' ? 'trapper' : null);
  let state: EffectState | undefined = p.volatiles[id];
  if (state === undefined) {
    // Assigned: a starter that throws or refuses on a fresh battle is not run.
    const condition = dex.conditions.get(id);
    state = battle.initEffectState({
      id,
      name: condition.name || id,
      target: p,
      source,
      sourceSlot: source.getSlot(),
      ...(sourceEffect !== null ? { sourceEffect } : {}),
      ...(condition.duration ? { duration: condition.duration } : {}),
    });
    p.volatiles[id] = state;
    if (id === 'trapped' && !dex.getImmunity('trapped', p)) {
      // A Ghost-type is immune to `addVolatile('trapped')` (a Tera Ghost after Mean Look), yet the simulator keeps the volatile
      // and `tryTrap` does not trap it: link the two as pokemon.ts does after a start.
      state['linkedPokemon'] = [foe];
      state['linkedStatus'] = 'trapper';
      const held: EffectState | undefined = foe.volatiles['trapper'];
      if (held === undefined) {
        foe.volatiles['trapper'] = battle.initEffectState({
          id: 'trapper', name: 'trapper', target: foe, source: p, sourceSlot: p.getSlot(), linkedPokemon: [p], linkedStatus: 'trapped',
        });
      } else {
        (held['linkedPokemon'] as Pokemon[]).push(p);
      }
    }
  }

  if (id === 'twoturnmove' || id === 'choicelock') state['move'] = move;
  if (id === 'protosynthesis' || id === 'quarkdrive') {
    state['bestStat'] = exact?.bestStat ?? p.getBestStat(true, true);
    // A Booster Energy that has been eaten keeps the boost without the weather or terrain; the item is the sign of it.
    // A guess from `lastItem`, named in decision 0040: the description has no flag for it.
    state['fromBooster'] = toId(d.lastItem) === 'boosterenergy';
  }
  // Values a player cannot count: the stand-ins, conditional on the turns since the effect began.
  if (id === 'confusion' && exact?.time === undefined) state['time'] = draw(stand, Math.max(2, k + 1), 6) - k;
  if (id === 'lockedmove') {
    if (exact?.trueDuration === undefined) state['trueDuration'] = Math.max(1, draw(stand, Math.max(2, k + 1), 4) - k);
    // The simulator sets the duration back to 2 at each use, and a turn's end takes one off: at a request it is 1 (pinned by a test).
    state['duration'] = exact?.duration ?? 1;
  } else if (id === 'stall') {
    // The same: Protect's counter is started or restarted with a duration of 2 and is 1 at the next request.
    state['duration'] = exact?.duration ?? 1;
  } else if (id === 'partiallytrapped' && exact?.duration === undefined && effect.began !== null) {
    // 5 or 6 turns (8 when the trapper holds Grip Claw), conditional on the turns since it began.
    state['duration'] = foe.hasItem('gripclaw') ? Math.max(1, 8 - k) : Math.max(1, draw(stand, Math.max(5, k + 1), 7) - k);
  } else {
    settleDuration(state, effect, turn, `on ${d.name}`);
  }
  overwrite(state, effect);
  // A two-turn move charging holds its own volatile as well (Fly, Dig, Dive, Bounce, Phantom Force, Shadow Force).
  const own = toId(move ?? '');
  if (id === 'twoturnmove' && TWO_TURN_OWN.includes(own) && !d.effects.some((other) => other.id === own)) {
    setVolatile(battle, p, d, foe, { id: own, began: effect.began }, turn, stand);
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
