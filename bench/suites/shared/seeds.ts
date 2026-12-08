import type { MatchPair } from '@battlelens/arena';
import type { FormatId, Seed } from '@battlelens/core';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';

/** The seed ranges of the implementation plan's section 6.11: battle seeds and team seeds for each use. */
export const SEED_BASES = {
  baseline: { battle: 1_000_000, teams: 2_000_000 },
  tuning: { battle: 3_000_000, teams: 4_000_000 },
  reporting: { battle: 5_000_000, teams: 6_000_000 },
  measurement: { battle: 7_000_000, teams: 8_000_000 },
} as const;
export type SeedRange = keyof typeof SEED_BASES;
export const SET_TABLE_SEED_BASE = 10_000_000;
export const MAX_PAIRS = 500_000;

/** Pair k: battle seed seed4(battle + k); teams generated from seed4(teams + 2k) and seed4(teams + 2k + 1), sources 'generated'. */
export function pairsFor(
  format: FormatId,
  range: SeedRange,
  count: number,
): { pairs: MatchPair[]; seeds: { battle: Seed[]; teams: Seed[] } } {
  if (!Number.isInteger(count) || count < 1 || count > MAX_PAIRS) {
    throw new RangeError(`pairsFor: count must be an integer from 1 to ${MAX_PAIRS}, got ${count}`);
  }
  const { battle, teams } = SEED_BASES[range];
  const pairs: MatchPair[] = [];
  const battleSeeds: Seed[] = [];
  const teamSeeds: Seed[] = [];
  for (let k = 0; k < count; k++) {
    const battleSeed = seed4(battle + k);
    const p1Seed = seed4(teams + 2 * k);
    const p2Seed = seed4(teams + 2 * k + 1);
    battleSeeds.push(battleSeed);
    teamSeeds.push(p1Seed, p2Seed);
    pairs.push({
      seed: battleSeed,
      teams: {
        p1: { packed: generateTeam(format, p1Seed), source: { kind: 'generated', seed: p1Seed } },
        p2: { packed: generateTeam(format, p2Seed), source: { kind: 'generated', seed: p2Seed } },
      },
    });
  }
  return { pairs, seeds: { battle: battleSeeds, teams: teamSeeds } };
}
