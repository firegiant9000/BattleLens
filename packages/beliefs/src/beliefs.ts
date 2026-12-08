import { AdapterError, opponentOf } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { setKey } from './table.js';
import type { PokemonSet, SetTable, TableSet } from './table.js';

/** The view's tracked Pokémon (beliefs may import core and player-view only). */
type TrackedPokemon = PlayerView['tracked']['sides']['p1']['team'][number];

export interface WeightedSet {
  readonly set: PokemonSet;
  readonly weight: number;
}

export interface Belief {
  /** The tracked Pokémon's name. */
  readonly name: string;
  /** Its firstSpecies: what the table is looked up by (see FIRST_SHOWN_KEYS). */
  readonly species: string;
  /** False: the evidence fitted no set, and `sets` is the start again. */
  readonly fits: boolean;
  /** In the table's order (count descending, then setKey); the weights sum to 1. */
  readonly sets: readonly WeightedSet[];
}

/**
 * The table's key is the species truth gives a Pokémon at battle start; a tracked Pokémon's `firstSpecies` is
 * the forme the first protocol line showed. They differ for four formes (decisions 0030 point 5f, 0035 point 4,
 * 0036): the simulator shows Greninja-Bond as Greninja, Rockruff-Dusk as Rockruff, Terapagos-Terastal as
 * Terapagos, and Minior-Meteor as the colour of its core. A first-shown forme can so stand for several keys, and
 * the belief starts from the sets of all of them. The red core is the base species, named `Minior` by the
 * simulator (its pokedex entry has `baseForme: 'Red'`); no line says `Minior-Red`. Any other species is its own key.
 */
const MINIOR_COLOURS = ['Blue', 'Green', 'Indigo', 'Orange', 'Violet', 'Yellow'] as const;
const FIRST_SHOWN_KEYS: Readonly<Record<string, readonly string[]>> = {
  Greninja: ['Greninja', 'Greninja-Bond'],
  Rockruff: ['Rockruff', 'Rockruff-Dusk'],
  Terapagos: ['Terapagos', 'Terapagos-Terastal'],
  Minior: ['Minior', 'Minior-Meteor'],
  ...Object.fromEntries(MINIOR_COLOURS.map((colour) => [`Minior-${colour}`, [`Minior-${colour}`, 'Minior-Meteor']])),
};

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The sets of every table key the first-shown forme can stand for, counts added, in the table's order. */
function startSets(species: string, table: SetTable): TableSet[] {
  const keys = (Object.hasOwn(FIRST_SHOWN_KEYS, species) ? FIRST_SHOWN_KEYS[species] : undefined) ?? [species];
  const present = keys.filter((key) => Object.hasOwn(table.species, key));
  if (present.length === 0) {
    throw new AdapterError('unlisted-species', `the set table ${table.id} has no sets for ${species}`);
  }
  if (present.every((key) => table.species[key]!.length === 0)) {
    throw new AdapterError('unlisted-species', `the set table ${table.id} has no sets for ${species}`);
  }
  const merged = new Map<string, TableSet>();
  for (const key of present) {
    for (const set of table.species[key]!) {
      const id = setKey(set);
      const have = merged.get(id);
      merged.set(id, have === undefined ? set : { ...have, count: have.count + set.count });
    }
  }
  const entries = [...merged.entries()];
  entries.sort(([ka, a], [kb, b]) => b.count - a.count || byCodeUnit(ka, kb));
  return entries.map(([, set]) => set);
}

const COPYING = ['transform', 'mimic'];

/**
 * Whether the view lists moves for this Pokémon that need not be moves of its set. The tracker never gives a
 * transformed Pokémon an effect; the view shows it as another species whose ability is not its original (or
 * unknown). An Imposter Ditto never uses Transform, so a list holding transform or mimic is no sign of
 * copying on its own, but after its first transformation the copied moves stay listed with transform among
 * them (decision 0036 point 4).
 */
function movesMayBeCopied(pokemon: TrackedPokemon): boolean {
  const transformed =
    pokemon.species !== pokemon.firstSpecies && (pokemon.ability === null || !pokemon.ability.original);
  return transformed || pokemon.moves.some((move) => COPYING.includes(move));
}

/** Whether a set agrees with everything the view states of the Pokémon (decision 0036). */
function holds(pokemon: TrackedPokemon, set: TableSet): boolean {
  if (!movesMayBeCopied(pokemon) && !pokemon.moves.every((move) => set.moves.includes(move))) return false;
  const { item } = pokemon;
  if (item.state !== 'unseen' && item.original && item.id !== null && set.item !== item.id) return false;
  // A forme change can give an ability that did not come from elsewhere, so the ability is evidence only
  // while the Pokémon shows the forme it started in.
  const { ability } = pokemon;
  if (ability !== null && ability.original && pokemon.species === pokemon.firstSpecies && !abilityMatches(ability.id, set.ability)) {
    return false;
  }
  if (pokemon.teraType !== null && set.teraType !== pokemon.teraType) return false;
  return true;
}

/** As One is shown as `asone` and the ability of the horse it holds, which differ from the one id the set has. */
const AS_ONE: Readonly<Record<string, readonly string[]>> = {
  asoneglastrier: ['asone', 'unnerve', 'chillingneigh'],
  asonespectrier: ['asone', 'unnerve', 'grimneigh'],
};
function abilityMatches(shown: string, setAbility: string): boolean {
  return shown === setAbility || (Object.hasOwn(AS_ONE, setAbility) && AS_ONE[setAbility]!.includes(shown));
}

const plain = (set: TableSet): PokemonSet => ({
  moves: [...set.moves],
  item: set.item,
  ability: set.ability,
  teraType: set.teraType,
  level: set.level,
  evs: { ...set.evs },
  ivs: { ...set.ivs },
  nature: set.nature,
});

function weighted(sets: readonly TableSet[]): WeightedSet[] {
  const total = sets.reduce((sum, set) => sum + set.count, 0);
  return sets.map((set) => ({ set: plain(set), weight: set.count / total }));
}

/** The belief with no evidence: the sets of every table key the first-shown forme can stand for, by count. */
export function startBelief(name: string, firstSpecies: string, table: SetTable): Belief {
  return { name, species: firstSpecies, fits: true, sets: weighted(startSets(firstSpecies, table)) };
}

/** One belief per Pokémon of the opposing side's tracked team, in its order. */
export function beliefsOf(view: PlayerView, table: SetTable): Belief[] {
  const opposing = view.tracked.sides[opponentOf(view.side)];
  return opposing.team.map((pokemon) => {
    const start = startSets(pokemon.firstSpecies, table);
    const fitting = start.filter((set) => holds(pokemon, set));
    const fits = fitting.length > 0;
    return { name: pokemon.name, species: pokemon.firstSpecies, fits, sets: weighted(fits ? fitting : start) };
  });
}

/** One set per belief, in order, with one call of `random` for each: the first set whose cumulative weight exceeds the draw. */
export function sampleSets(beliefs: readonly Belief[], random: () => number): PokemonSet[] {
  return beliefs.map((belief) => {
    const draw = random();
    if (!Number.isFinite(draw) || draw < 0 || draw >= 1) {
      throw new RangeError(`sampleSets: random() gave ${draw}, which is not a number in [0, 1)`);
    }
    let cumulative = 0;
    for (const { set, weight } of belief.sets) {
      cumulative += weight;
      if (cumulative > draw) return set;
    }
    // The weights add up to 1 only to rounding, so a draw just under 1 can pass the last cumulative sum.
    return belief.sets[belief.sets.length - 1]!.set;
  });
}
