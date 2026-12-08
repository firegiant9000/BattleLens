import ps from 'pokemon-showdown';
import { SimulatorError } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { generatorSpeciesIds, requireFormat, simulate } from './handle.js';

export interface MoveInfo {
  readonly id: string;
  readonly name: string;
  readonly category: 'Physical' | 'Special' | 'Status';
  /** True when one use can hit more than once (the simulator's `multihit` is set). */
  readonly multiHit: boolean;
  /** The PP with PP Ups, as a battle's move slot has it at the start (the base PP for a move that takes no PP Ups). */
  readonly maxPp: number;
}

/** A move as the format's data has it. An unknown move is a SimulatorError. */
export function moveInfo(format: FormatId, move: string): MoveInfo {
  const dex = ps.Dex.forFormat(requireFormat(format));
  const found = simulate(`reading the move ${JSON.stringify(move)}`, () => dex.moves.get(move));
  if (!found.exists) throw new SimulatorError(`${format} has no move ${JSON.stringify(move)}`);
  return { id: found.id, name: found.name, category: found.category, multiHit: Boolean(found.multihit),
    maxPp: found.noPPBoosts ? found.pp : Math.floor((found.pp * 8) / 5),
  };
}

export interface BaseStats {
  readonly hp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}

export interface SpeciesInfo {
  /** The simulator's name, for example `Gastrodon-East`. */
  readonly name: string;
  readonly baseSpecies: string;
  /** For a cosmetic forme, the name of the species whose `cosmeticFormes` lists it; otherwise `null`. */
  readonly cosmeticOf: string | null;
  readonly baseStats: BaseStats;
  readonly types: readonly string[];
  /** Ability names, in the order of the simulator's ability slots. */
  readonly abilities: readonly string[];
}

function readSpecies(dex: ReturnType<typeof ps.Dex.forFormat>, name: string, format: FormatId): SpeciesInfo {
  const found = simulate(`reading the species ${JSON.stringify(name)}`, () => dex.species.get(name));
  if (!found.exists) throw new SimulatorError(`${format} has no species ${JSON.stringify(name)}`);
  const base = dex.species.get(found.baseSpecies);
  const isCosmetic = found.baseSpecies !== found.name && (base.cosmeticFormes ?? []).includes(found.name);
  const { hp, atk, def, spa, spd, spe } = found.baseStats;
  return {
    name: found.name,
    baseSpecies: found.baseSpecies,
    cosmeticOf: isCosmetic ? base.name : null,
    baseStats: { hp, atk, def, spa, spd, spe },
    types: [...found.types],
    abilities: Object.values(found.abilities),
  };
}

/** A species or forme as the format's data has it. An unknown name is a SimulatorError. */
export function speciesInfo(format: FormatId, name: string): SpeciesInfo {
  return readSpecies(ps.Dex.forFormat(requireFormat(format)), name, format);
}

type SimSpecies = ReturnType<ReturnType<typeof ps.Dex.forFormat>['species']['get']>;

/**
 * The formats whose generator `generatorFormeNames` and `generatorSpeciesIds` were compared with, line
 * by line, in pokemon-showdown 0.11.11. A format is added here only after the same comparison.
 */
const MIRRORED_FORMATS: ReadonlySet<string> = new Set(['gen9randombattle']);

/**
 * The names the generator's `getForme` can return for a species, as an if / else-if chain in the
 * generator's own order. Where `getForme` samples `""` the bare base name is included.
 */
function generatorFormeNames(species: SimSpecies, gen: number, mod: string): string[] {
  if (typeof species.battleOnly === 'string') return [species.battleOnly];
  if (species.cosmeticFormes) return [species.name, ...species.cosmeticFormes];
  if (species.name.endsWith('-Gmax')) return [species.name.slice(0, -5)];
  if (['Dudunsparce', 'Maushold', 'Polteageist', 'Sinistcha', 'Zarude'].includes(species.baseSpecies)) {
    return [species.name, ...(species.otherFormes ?? [])];
  } else if (species.baseSpecies === 'Basculin') {
    return ['Basculin', 'Basculin-Blue-Striped'];
  } else if (species.baseSpecies === 'Magearna') {
    return ['Magearna', 'Magearna-Original'];
  } else if (species.baseSpecies === 'Keldeo' && gen <= 7) {
    return ['Keldeo', 'Keldeo-Resolute'];
  } else if (species.baseSpecies === 'Pikachu' && gen >= 8 && !mod.startsWith('champions')) {
    return ['Pikachu', ...['-Original', '-Hoenn', '-Sinnoh', '-Unova', '-Kalos', '-Alola', '-Partner', '-World'].map((s) => `Pikachu${s}`)];
  }
  return [species.name];
}

/**
 * Every species in the generator's set data together with its cosmetic formes, plus every name the
 * generator's `getForme` can write over a set-data species. The two are deliberately not the same
 * list: the set-data species' own name is always included even when the generator writes another
 * name for it (Zacian-Crowned is written as Zacian), so not every listed name can appear on a set.
 * Sorted by name, no duplicates.
 *
 * Only the formats in MIRRORED_FORMATS are answered; any other format is a SimulatorError. The
 * simulator's other random formats take their sets from elsewhere (doubles sets, the Gen 1 data file,
 * a generation drawn at the start of the battle) or name their Pokémon by other rules, and for them
 * this function would return a wrong list without any sign of it.
 */
export function fieldableSpecies(format: FormatId): SpeciesInfo[] {
  const simFormat = requireFormat(format);
  if (!MIRRORED_FORMATS.has(format)) {
    throw new SimulatorError(
      `fieldableSpecies has been checked against the team generator of ${[...MIRRORED_FORMATS].join(', ')} only, not of ${format}`,
    );
  }
  const ids = generatorSpeciesIds(simFormat);
  if (!ids) throw new SimulatorError(`format ${format} has no team generator with set data`);
  const dex = ps.Dex.forFormat(simFormat);
  const names = new Set<string>();
  for (const id of ids) {
    const species = dex.species.get(id);
    if (!species.exists) throw new SimulatorError(`${format} set data has the id ${JSON.stringify(id)}, which the dex does not know`);
    // On purpose, apart from the generator: the set-data species' own name.
    names.add(species.name);
    for (const name of generatorFormeNames(species, dex.gen, simFormat.mod)) names.add(name);
  }
  return [...names]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => readSpecies(dex, name, format));
}
