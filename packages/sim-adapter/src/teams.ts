import ps from 'pokemon-showdown';
import { SimulatorError } from '@battlelens/core';
import type { FormatId, Seed } from '@battlelens/core';
import { requireFormat, simulate, toSimSeed } from './handle.js';

const { TeamValidator, Teams } = ps;

type SimSets = NonNullable<ReturnType<typeof Teams.unpack>>;

/** Unpacks a packed team. Text that is not a packed team, or that holds no Pokémon, is an error. */
export function requireTeam(team: string, what = 'the team'): SimSets {
  if (typeof team !== 'string') throw new SimulatorError(`${what} is not a packed team string`);
  const sets = simulate(`unpacking ${what}`, () => Teams.unpack(team));
  if (!sets || sets.length === 0) throw new SimulatorError(`${what} is not a packed team with at least one Pokémon`);
  return sets;
}

/**
 * Generates a team with the format's own generator and returns it packed. The seed is required: the
 * simulator's generator is unseeded unless it is given one.
 */
export function generateTeam(format: FormatId, seed: Seed): string {
  const simFormat = requireFormat(format);
  if (!simFormat.team) throw new SimulatorError(`format ${format} has no team generator`);
  const simSeed = toSimSeed(seed);
  return simulate(`generating a ${format} team`, () => Teams.pack(Teams.generate(simFormat, { seed: simSeed })));
}

/** Converts a team in the simulator's export text format to a packed team. */
export function importTeam(text: string): string {
  const sets = simulate('reading an exported team', () => Teams.import(text));
  if (!sets || sets.length === 0) throw new SimulatorError('the exported team text holds no Pokémon');
  return Teams.pack(sets);
}

export function teamSize(team: string): number {
  return requireTeam(team).length;
}

/** The same team with the Pokémon at `lead` (counted from 0) moved to the front. */
export function leadWith(team: string, lead: number): string {
  const sets = requireTeam(team);
  const first = Number.isInteger(lead) ? sets[lead] : undefined;
  if (!first) throw new RangeError(`lead ${lead} is outside a team of ${sets.length}`);
  return Teams.pack([first, ...sets.filter((_, index) => index !== lead)]);
}

/** Checks a packed team against a format's rules. Returns the simulator's problems; none means legal. */
export function validateTeam(format: FormatId, team: string): string[] {
  const simFormat = requireFormat(format);
  const sets = requireTeam(team);
  return simulate(`validating a team for ${format}`, () => new TeamValidator(simFormat).validateTeam(sets)) ?? [];
}
