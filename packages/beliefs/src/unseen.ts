import { opponentOf } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { sampleSets, startBelief } from './beliefs.js';
import type { Belief } from './beliefs.js';
import type { PokemonSet, SetTable } from './table.js';

export interface UnseenSpecies {
  readonly species: string;
  /** The weights of a description sum to 1. */
  readonly weight: number;
}

export interface UnseenDescription {
  /** How many opposing Pokémon have not appeared. */
  readonly count: number;
  /** In the order of the species' names (by code unit). */
  readonly species: readonly UnseenSpecies[];
}

export interface UnseenDraw {
  /** The sets of the Pokémon that have appeared, as `sampleSets` draws them. */
  readonly seen: PokemonSet[];
  /** The species not seen, in the order drawn, each with a set. */
  readonly unseen: { readonly species: string; readonly set: PokemonSet }[];
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * How many opposing Pokémon have not appeared (the side's size less the Pokémon tracked), and the weight of
 * every table species not seen: the sum of the counts of its sets, over the sum for all of them. A species is
 * seen when a tracked Pokémon's firstSpecies is that table key exactly.
 *
 * UNDECIDED (left to a measurement): whether a seen species rules out its other forms. Today it does not: a
 * seen Greninja leaves Greninja-Bond in the pool as its own species. A drawn species goes through startBelief,
 * which merges forme keys via FIRST_SHOWN_KEYS, so a drawn Greninja can get a Greninja-Bond set while
 * Greninja-Bond stays in the pool as its own species.
 */
export function unseenOf(view: PlayerView, table: SetTable): UnseenDescription {
  const side = view.tracked.sides[opponentOf(view.side)];
  const seen = new Set(side.team.map((pokemon) => pokemon.firstSpecies));
  const counts: [string, number][] = [];
  let total = 0;
  for (const name of Object.keys(table.species).sort(byCodeUnit)) {
    if (seen.has(name)) continue;
    const count = table.species[name]!.reduce((sum, set) => sum + set.count, 0);
    if (count <= 0) continue;
    counts.push([name, count]);
    total += count;
  }
  return {
    count: Math.max(0, side.size - side.team.length),
    species: counts.map(([species, count]) => ({ species, weight: count / total })),
  };
}

function checked(random: () => number): number {
  const draw = random();
  if (!Number.isFinite(draw) || draw < 0 || draw >= 1) {
    throw new RangeError(`drawUnseen: random() gave ${draw}, which is not a number in [0, 1)`);
  }
  return draw;
}

/**
 * The sets of the Pokémon that have appeared (`sampleSets`, one call of `random` each, first), then `count`
 * different species by weight without putting one back: one call per species, against the weights of those
 * left, followed by one call for its set, drawn from the start belief of the species (6.6).
 */
export function drawUnseen(
  beliefs: readonly Belief[],
  unseen: UnseenDescription,
  table: SetTable,
  random: () => number,
): UnseenDraw {
  if (unseen.count > unseen.species.length) {
    throw new RangeError(`drawUnseen: ${unseen.count} species wanted, ${unseen.species.length} possible`);
  }
  const seen = sampleSets(beliefs, random);
  const left = [...unseen.species];
  const drawn: UnseenDraw['unseen'] = [];
  for (let i = 0; i < unseen.count; i++) {
    const total = left.reduce((sum, s) => sum + s.weight, 0);
    const target = checked(random) * total;
    let cumulative = 0;
    let index = left.length - 1;
    for (let j = 0; j < left.length; j++) {
      cumulative += left[j]!.weight;
      if (cumulative > target) {
        index = j;
        break;
      }
    }
    const [{ species }] = left.splice(index, 1) as [UnseenSpecies];
    const [set] = sampleSets([startBelief(species, species, table)], random) as [PokemonSet];
    drawn.push({ species, set });
  }
  return { seen, unseen: drawn };
}
