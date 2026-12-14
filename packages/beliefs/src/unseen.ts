import type { PlayerView } from '@battlelens/player-view';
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

export function unseenOf(_view: PlayerView, _table: SetTable): UnseenDescription {
  return { count: -1, species: [] };
}

export function drawUnseen(
  _beliefs: readonly Belief[],
  _unseen: UnseenDescription,
  _table: SetTable,
  _random: () => number,
): UnseenDraw {
  return { seen: [], unseen: [] };
}
