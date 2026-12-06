// The tracker: one player's protocol lines in, a plain-data view of what they have shown out.
// The client's Battle is reached only through wrap and unwrap, and never leaves this file.
import { Battle } from '@pkmn/client';
import type { Pokemon, Side } from '@pkmn/client';
import { Generations } from '@pkmn/data';
import { Dex } from '@pkmn/dex';
import { Protocol } from '@pkmn/protocol';
import type { PokemonIdent } from '@pkmn/protocol';
import { AdapterError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { TrackedBattle, TrackedBoosts, TrackedItem, TrackedPokemon, TrackedSide } from './types.js';

declare const trackerBrand: unique symbol;

/** Follows one player's battle. Outside this package it is opaque: use `feed` and `viewOf`. */
export interface Tracker {
  readonly [trackerBrand]: true;
}

interface TrackerState {
  readonly battle: Battle;
  /** The forme the first line that showed a Pokémon gave, keyed `p1|Name`. The client keeps no such thing. */
  readonly firstSpecies: Map<string, string>;
  /** Names (keyed `p1|Name`) whose current item the stream showed came from elsewhere. */
  readonly itemTaken: Set<string>;
  /** Names whose current ability the stream showed came from elsewhere; a switch-in clears it, as the client does. */
  readonly abilityTaken: Set<string>;
  /** Names (keyed `p1|Name`) to the ability id the client guessed for a forme change, until the stream shows one. */
  readonly abilityGuessed: Map<string, string>;
  /** The names in `abilityGuessed` whose guess is the ability a transformer kept because the target's was not shown. */
  readonly transformGuess: Set<string>;
  /** How often each move was shown used, keyed `p1|Name`, then by move id. */
  readonly uses: Map<string, Map<string, number>>;
  /** Set once a line has failed; the client may be half-updated, so the tracker is not used again. */
  failure: string | null;
}

// An item that arrives by one of these moves or abilities is not the one the Pokémon began with.
const ITEM_SOURCES: ReadonlySet<string> = new Set([
  'trick',
  'switcheroo',
  'thief',
  'covet',
  'pickpocket',
  'magician',
  'bestow',
]);
// An ability that arrives by one of these is not the one the Pokémon began with.
const ABILITY_SOURCES: ReadonlySet<string> = new Set([
  'skillswap',
  'mummy',
  'lingeringaroma',
  'wanderingspirit',
  'roleplay',
  'entrainment',
  'doodle',
  'worryseed',
  'simplebeam',
  'trace',
  'receiver',
  'powerofalchemy',
]);

/** `p2a: Name` as the key `p2|Name`. */
function keyOf(ident: unknown): string | null {
  if (typeof ident !== 'string' || !/^p[12][a-z]?: /.test(ident)) return null;
  return `${ident.slice(0, 2)}|${ident.slice(ident.indexOf(': ') + 2)}`;
}

/** The id of the effect after `move: `, `ability: ` or `item: `. */
function effectId(text: unknown): string {
  return typeof text === 'string' ? idOf(text.replace(/^[^:]*:\s*/, '')) : '';
}

/**
 * Notes what the client does not keep: where an item or ability came from, and the moves used. Called
 * once the client has taken the line.
 */
function noteCarried(state: TrackerState, args: readonly unknown[], kwArgs: Record<string, unknown>): void {
  const type = args[0];
  const key = keyOf(args[1]);
  const from = effectId(kwArgs.from);
  if (type === 'switch' || type === 'drag') {
    if (key !== null) {
      state.abilityTaken.delete(key);
      // Transform ends when the Pokémon leaves, and its own ability is then the one it showed.
      if (state.transformGuess.delete(key)) state.abilityGuessed.delete(key);
    }
  } else if (type === '-item') {
    if (key !== null && ITEM_SOURCES.has(from)) state.itemTaken.add(key);
  } else if (type === 'detailschange') {
    // The client gives the new forme its first listed ability, which is a guess when the forme has several.
    if (key === null || typeof args[2] !== 'string') return;
    const species = state.battle.gen.species.get(args[2].split(',')[0]!.trim());
    const abilities = new Set(Object.values(species?.abilities ?? {}).map((name) => idOf(name)));
    const first = species?.abilities?.['0'];
    if (abilities.size > 1 && first) state.abilityGuessed.set(key, idOf(first));
    else state.abilityGuessed.delete(key);
  } else if (type === '-transform') {
    // The client gives the transformer the target's ability, which is empty when the stream never showed
    // it, and the view would then fall back to the transformer's own. The copy is not its original ability.
    if (key === null || typeof args[1] !== 'string') return;
    state.abilityTaken.add(key);
    const poke = state.battle.getPokemon(args[1] as PokemonIdent);
    if (poke && !poke.ability && poke.baseAbility) {
      state.abilityGuessed.set(key, poke.baseAbility);
      state.transformGuess.add(key);
    }
  } else if (type === '-ability') {
    if (key !== null) {
      state.abilityGuessed.delete(key);
      state.transformGuess.delete(key);
    }
    if (key !== null && ABILITY_SOURCES.has(from)) state.abilityTaken.add(key);
  } else if (type === '-activate') {
    // Skill Swap and Wandering Spirit change both Pokémon; Mummy and Lingering Aroma change the one in `[of]`.
    const effect = effectId(args[2]);
    if (!ABILITY_SOURCES.has(effect)) return;
    // The client reads the other Pokémon of a swap from the fourth argument; the simulator also writes `[of]`.
    const others = [keyOf(kwArgs.of), keyOf(args[3])];
    for (const other of others) if (other !== null) state.abilityTaken.add(other);
    if (key !== null && (effect === 'skillswap' || effect === 'wanderingspirit')) state.abilityTaken.add(key);
  } else if (type === 'move') {
    // A move another move called carries `[from] move: X`, and a locked move `[from]lockedmove`.
    if (key === null || kwArgs.from !== undefined || typeof args[2] !== 'string') return;
    const id = idOf(args[2]);
    if (id === 'struggle') return;
    const counts = state.uses.get(key) ?? new Map<string, number>();
    counts.set(id, (counts.get(id) ?? 0) + 1);
    state.uses.set(key, counts);
  }
}

/** Records the forme a `|switch|`, `|drag|` or `|replace|` line shows, the first time it shows that name. */
function noteFirstSpecies(state: TrackerState, args: readonly unknown[]): void {
  if (args[0] !== 'switch' && args[0] !== 'drag' && args[0] !== 'replace') return;
  const ident = args[1];
  const details = args[2];
  if (typeof ident !== 'string' || typeof details !== 'string') return;
  const key = `${ident.slice(0, 2)}|${ident.slice(ident.indexOf(': ') + 2)}`;
  if (!state.firstSpecies.has(key)) state.firstSpecies.set(key, details.split(',')[0]!.trim());
}

function wrap(state: TrackerState): Tracker {
  return state as unknown as Tracker;
}

function unwrap(tracker: Tracker): TrackerState {
  return tracker as unknown as TrackerState;
}

// The filter keeps National Dex data. Built once: it is large and read-only.
const generations = new Generations(Dex, (d) => !!d.exists);

export function createTracker(): Tracker {
  return wrap({
    battle: new Battle(generations),
    firstSpecies: new Map(),
    itemTaken: new Set(),
    abilityTaken: new Set(),
    abilityGuessed: new Map(),
    transformGuess: new Set(),
    uses: new Map(),
    failure: null,
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Applies the lines in order. `add` alone is enough: the client updates its state as each line is
 * added (its README feeds it line by line and calls nothing else per chunk).
 *
 * The client drops, without a word, text that is not a protocol line, a line whose type the protocol
 * library does not know, and a weather it has no name for. All three are refused here instead, so that
 * none can pass for "nothing happened". What the client does with a line of a known type is its own: a
 * line that names a Pokémon the stream never showed is applied to the active one, and an HP text it
 * cannot read changes nothing.
 */
export function feed(tracker: Tracker, lines: readonly string[]): void {
  const state = unwrap(tracker);
  if (state.failure !== null) {
    throw new AdapterError('protocol-exception', `the tracker is broken: ${state.failure}`);
  }
  lines.forEach((line, index) => {
    try {
      // Text with no leading `|` is chat to the protocol library, which the client has no handler for.
      // The simulator writes none, so here it is a protocol line that lost its beginning.
      if (!line.startsWith('|')) throw new Error('a protocol line starts with |');
      const { args, kwArgs } = Protocol.parseBattleLine(line);
      if (Protocol.key(args) === undefined) {
        throw new Error('the protocol library does not know this type of line');
      }
      if (args[0] === '-weather' && !WEATHER_LINE_IDS.has(idOf(args[1]))) {
        throw new Error('the weather is not one this tracker knows');
      }
      state.battle.add(args, kwArgs);
      noteFirstSpecies(state, args);
      noteCarried(state, args, kwArgs as Record<string, unknown>);
    } catch (error) {
      const message = `line ${index} of the chunk, ${JSON.stringify(line)}: ${describe(error)}`;
      state.failure = `it failed earlier on ${message}`;
      throw new AdapterError('protocol-exception', message, { cause: error });
    }
  });
}

// The client keeps a display name for the weather. This turns it back into the protocol id.
const WEATHER_IDS = new Map<string, string>([
  ['Sun', 'sunnyday'],
  ['Rain', 'raindance'],
  ['Sand', 'sandstorm'],
  ['Hail', 'hail'],
  ['Snow', 'snowscape'],
  ['Harsh Sunshine', 'desolateland'],
  ['Heavy Rain', 'primordialsea'],
  ['Strong Winds', 'deltastream'],
]);

// What a `|-weather|` line may name: one of those ids, or `none` when the weather ends.
const WEATHER_LINE_IDS: ReadonlySet<string> = new Set([...WEATHER_IDS.values(), 'none']);

/** A name as an id, the way the protocol does it: lower case, letters and digits only. */
function idOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function weatherOf(battle: Battle): string | null {
  const name = battle.field.weather;
  if (!name) return null;
  const id = WEATHER_IDS.get(name);
  if (id === undefined) {
    throw new AdapterError(
      'protocol-exception',
      `the client holds a weather this tracker does not know: ${JSON.stringify(name)}`,
    );
  }
  return id;
}

function boostsOf(pokemon: Pokemon): TrackedBoosts {
  const stage = (key: keyof TrackedBoosts): number => pokemon.boosts[key] ?? 0;
  return {
    atk: stage('atk'),
    def: stage('def'),
    spa: stage('spa'),
    spd: stage('spd'),
    spe: stage('spe'),
    accuracy: stage('accuracy'),
    evasion: stage('evasion'),
  };
}

function itemOf(pokemon: Pokemon, original: boolean): TrackedItem {
  if (pokemon.item) return { state: 'held', id: pokemon.item, original };
  // `lastItem` is the id the stream named when the item left; it is empty only if none was ever named.
  if (pokemon.lastItem) return { state: 'gone', id: pokemon.lastItem, original };
  return { state: 'unseen' };
}

function pokemonOf(pokemon: Pokemon, firstSpecies: string, key: string, state: TrackerState): TrackedPokemon {
  const moves = pokemon.side.battle.gen.moves;
  const moveIds = pokemon.moveSlots.filter((slot) => !moves.get(slot.id)?.isZ).map((slot) => slot.id);
  const counts = state.uses.get(key);
  const shown = pokemon.ability || pokemon.baseAbility;
  const abilityId = state.abilityGuessed.get(key) === shown ? '' : shown;
  return {
    name: pokemon.name,
    firstSpecies,
    level: pokemon.level,
    fainted: pokemon.fainted,
    species: pokemon.speciesForme,
    hp: pokemon.hp,
    maxHp: pokemon.maxhp,
    status: pokemon.status ?? '',
    boosts: boostsOf(pokemon),
    // The client turns a signature Z-Move and a status Z-Move back into the move that was powered up,
    // but it lists a type-based Z-Move (Gigavolt Havoc) under its own name. That is no move slot: the
    // stream shows the Z-Move's type and not which move it came from, so it is left out.
    moves: moveIds,
    item: itemOf(pokemon, !state.itemTaken.has(key)),
    ability: abilityId ? { id: abilityId, original: !state.abilityTaken.has(key) } : null,
    teraType: pokemon.terastallized ?? null,
    moveUses: Object.fromEntries(moveIds.map((id) => [id, counts?.get(id) ?? 0])),
  };
}

const PENDING_MOVES: ReadonlySet<string> = new Set(['futuresight', 'doomdesire']);

/**
 * The side's team, one entry per name. The client can hold two entries for one Pokémon (a Terastallized
 * Pokémon's search id is rewritten with its slot letter, so a later switch-in misses it and adds another).
 * The later entry is the one the later lines were applied to, so it gives the state; the moves of every
 * entry are kept, in the order shown.
 */
function teamOf(side: Side, id: SideId, state: TrackerState): TrackedPokemon[] {
  const team: TrackedPokemon[] = [];
  const indexOfName = new Map<string, number>();
  // The client object whose state each entry holds. The client's active Pokémon is the one the later lines
  // were applied to, so its state wins even when it is the earlier of two entries of one name (an Illusion
  // user's disguise and the real Pokémon it imitates, which the stream names alike, are such a pair).
  const owner: Pokemon[] = [];
  const activeObject = side.active[0];
  for (const pokemon of side.team) {
    const key = `${id}|${pokemon.name}`;
    const entry = pokemonOf(pokemon, state.firstSpecies.get(key) ?? pokemon.baseSpeciesForme, key, state);
    const index = indexOfName.get(pokemon.name);
    if (index === undefined) {
      indexOfName.set(pokemon.name, team.length);
      owner.push(pokemon);
      team.push(entry);
    } else {
      const earlier = team[index]!;
      const keepEarlier = owner[index] === activeObject;
      const [base, other] = keepEarlier ? [earlier, entry] : [entry, earlier];
      const moves = [...earlier.moves, ...entry.moves.filter((move) => !earlier.moves.includes(move))];
      // What the winning entry has not seen is still on the other one: it was shown before the Pokémon left.
      // A fainted Pokémon has no Tera type: the client clears it on the entry the faint line reached. Only the
      // merged entry's own faint counts: a fainted disguise entry must not wipe the live Pokémon's Tera type.
      // A faint is shown under the name, and an Illusion user shares its name with the Pokémon it imitates, so
      // a faint on either entry of a name holds for the merged entry, unless that entry is the active Pokémon
      // (alive, as it was shown after the faint).
      const active = (keepEarlier ? owner[index] : pokemon) === activeObject;
      const fainted = base.fainted || (other.fainted && !active);
      team[index] = {
        ...base,
        ...(fainted && !base.fainted ? { fainted, hp: 0 } : {}),
        firstSpecies: earlier.firstSpecies,
        moves,
        moveUses: Object.fromEntries(moves.map((move) => [move, state.uses.get(key)?.get(move) ?? 0])),
        item: base.item.state === 'unseen' ? other.item : base.item,
        ability: base.ability ?? other.ability,
        teraType: fainted ? null : (base.teraType ?? other.teraType),
      };
      if (!keepEarlier) owner[index] = pokemon;
    }
  }
  return team;
}

function sideOf(side: Side, id: SideId, state: TrackerState): TrackedSide {
  const team = teamOf(side, id, state);
  const activePokemon = side.active[0];
  const index = activePokemon ? team.findIndex((member) => member.name === activePokemon.name) : -1;
  return {
    active: index >= 0 ? team[index]! : null,
    activeIndex: index >= 0 ? index : null,
    team,
    size: side.totalPokemon,
    faintedCount: team.filter((member) => member.fainted).length,
    // The client deletes a condition when it ends, so every key is in effect. It also files a pending
    // Future Sight or Doom Desire under the user's side; that is no side condition, and is left out.
    conditions: Object.keys(side.sideConditions)
      .filter((id) => !PENDING_MOVES.has(id))
      .sort(),
  };
}

export function viewOf(tracker: Tracker): TrackedBattle {
  const state = unwrap(tracker);
  if (state.failure !== null) {
    throw new AdapterError('protocol-exception', `the tracker is broken: ${state.failure}`);
  }
  const { battle } = state;
  const sides: Record<SideId, TrackedSide> = {
    p1: sideOf(battle.p1, 'p1', state),
    p2: sideOf(battle.p2, 'p2', state),
  };
  return { turn: battle.turn, weather: weatherOf(battle), sides };
}
