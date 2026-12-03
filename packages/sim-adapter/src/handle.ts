// Internal to sim-adapter: the opaque battle handle, and the conversions between BattleLens types and
// the simulator's. Simulator type casts live in this file and nowhere else.
//
// The simulator is a CommonJS package. Plain Node gives an ES module only its default export, so
// values are always reached through `ps`; named imports are used for types only.
import ps from 'pokemon-showdown';
import type { Battle } from 'pokemon-showdown';
import { IllegalChoiceError, SimulatorError, toSeed } from '@battlelens/core';
import type { FormatId, Seed } from '@battlelens/core';

declare const simBattleBrand: unique symbol;

/**
 * A running battle. Outside this package it is opaque in its type: it is read and advanced only
 * through the functions exported here, and its state crosses package boundaries only as a snapshot
 * string. At run time it is the simulator's own object, so never cast it (decision 0013).
 */
export interface SimBattle {
  readonly [simBattleBrand]: true;
}

export function wrap(battle: Battle): SimBattle {
  return battle as unknown as SimBattle;
}

export function unwrap(battle: SimBattle): Battle {
  return battle as unknown as Battle;
}

export type SimFormat = ReturnType<typeof ps.Dex.formats.get>;

/** Looks a format up in the simulator. An unknown id, or an alias of another format, is an error. */
export function requireFormat(id: FormatId): SimFormat {
  const format = ps.Dex.formats.get(id);
  if (!format.exists || format.id !== id) {
    throw new SimulatorError(`the simulator has no format with the id ${JSON.stringify(id)}`);
  }
  return format;
}

/**
 * The species ids in the format's team generator's singles set data, or null when the format has no
 * generator or its generator has no such data. The generator is untyped in the simulator's declarations.
 */
export function generatorSpeciesIds(format: SimFormat): string[] | null {
  if (!format.team) return null;
  const generator = simulate(
    'creating the team generator',
    () => ps.Teams.getGenerator(format, '1,2,3,4'),
  ) as { randomSets?: Record<string, unknown> };
  return generator.randomSets ? Object.keys(generator.randomSets) : null;
}

type SimSeed = NonNullable<ConstructorParameters<typeof ps.Battle>[0]['seed']>;

/** Writes a seed the way the simulator stores a four-number seed: the numbers joined by commas. */
export function toSimSeed(seed: Seed): SimSeed {
  const [a, b, c, d] = toSeed(seed);
  return `${a},${b},${c},${d}`;
}

/** Runs simulator code. Anything it throws that is not already a typed error becomes a SimulatorError. */
export function simulate<T>(what: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof SimulatorError || error instanceof IllegalChoiceError) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new SimulatorError(`${what}: ${detail}`, { cause: error });
  }
}
