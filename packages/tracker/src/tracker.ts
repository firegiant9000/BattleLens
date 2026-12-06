// The tracker: one player's protocol lines in, a plain-data view of what they have shown out.
// The client's Battle is reached only through wrap and unwrap, and never leaves this file.
import { Battle } from '@pkmn/client';
import type { Pokemon, Side } from '@pkmn/client';
import { Generations } from '@pkmn/data';
import { Dex } from '@pkmn/dex';
import { Protocol } from '@pkmn/protocol';
import { AdapterError } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { TrackedBattle, TrackedBoosts, TrackedPokemon, TrackedSide } from './types.js';

declare const trackerBrand: unique symbol;

/** Follows one player's battle. Outside this package it is opaque: use `feed` and `viewOf`. */
export interface Tracker {
  readonly [trackerBrand]: true;
}

interface TrackerState {
  readonly battle: Battle;
  /** The forme the first line that showed a Pokémon gave, keyed `p1|Name`. The client keeps no such thing. */
  readonly firstSpecies: Map<string, string>;
  /** Set once a line has failed; the client may be half-updated, so the tracker is not used again. */
  failure: string | null;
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
  return wrap({ battle: new Battle(generations), firstSpecies: new Map(), failure: null });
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

function pokemonOf(pokemon: Pokemon, firstSpecies: string): TrackedPokemon {
  const moves = pokemon.side.battle.gen.moves;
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
    moves: pokemon.moveSlots.filter((slot) => !moves.get(slot.id)?.isZ).map((slot) => slot.id),
  };
}

const PENDING_MOVES: ReadonlySet<string> = new Set(['futuresight', 'doomdesire']);

/**
 * The side's team, one entry per name. The client can hold two entries for one Pokémon (a Terastallized
 * Pokémon's search id is rewritten with its slot letter, so a later switch-in misses it and adds another).
 * The later entry is the one the later lines were applied to, so it gives the state; the moves of every
 * entry are kept, in the order shown.
 */
function teamOf(side: Side, id: SideId, firstSpecies: ReadonlyMap<string, string>): TrackedPokemon[] {
  const team: TrackedPokemon[] = [];
  const indexOfName = new Map<string, number>();
  for (const pokemon of side.team) {
    const entry = pokemonOf(pokemon, firstSpecies.get(`${id}|${pokemon.name}`) ?? pokemon.baseSpeciesForme);
    const index = indexOfName.get(pokemon.name);
    if (index === undefined) {
      indexOfName.set(pokemon.name, team.length);
      team.push(entry);
    } else {
      const earlier = team[index]!;
      const moves = [...earlier.moves, ...entry.moves.filter((move) => !earlier.moves.includes(move))];
      team[index] = { ...entry, firstSpecies: earlier.firstSpecies, moves };
    }
  }
  return team;
}

function sideOf(side: Side, id: SideId, firstSpecies: ReadonlyMap<string, string>): TrackedSide {
  const team = teamOf(side, id, firstSpecies);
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
  const { firstSpecies } = state;
  const sides: Record<SideId, TrackedSide> = {
    p1: sideOf(battle.p1, 'p1', firstSpecies),
    p2: sideOf(battle.p2, 'p2', firstSpecies),
  };
  return { turn: battle.turn, weather: weatherOf(battle), sides };
}
