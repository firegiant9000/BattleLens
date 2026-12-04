import type { FormatId, Seed, SideId } from '@battlelens/core';
import { playGame } from './game.js';
import type { Agent } from './oracle.js';
import type { GameRecord, Provenance, RecordTeam } from './record.js';

export interface MatchPair {
  readonly seed: Seed;
  readonly teams: Readonly<Record<SideId, RecordTeam>>;
}

export interface PlayMatchOptions {
  readonly format: FormatId;
  readonly agents: readonly [a: Agent, b: Agent];
  readonly pairs: readonly MatchPair[];
  readonly provenance: Provenance;
}

/** The seed of the agent on `side` in game `game` of a pair: a 32-bit unsigned integer. */
export function agentSeed(seed: Seed, side: SideId, game: 0 | 1): number {
  let h = 0;
  for (const v of seed) h = (Math.imul(h, 31) + v) >>> 0;
  return (Math.imul(h, 4) + (side === 'p2' ? 1 : 0) + 2 * game) >>> 0;
}

/**
 * Plays each pair twice, the agents swapped and the teams staying on their sides. Two records per
 * pair, in order: pair 0 game 0, pair 0 game 1, pair 1 game 0, and so on.
 */
export function playMatch(options: PlayMatchOptions): GameRecord[] {
  const [a, b] = options.agents;
  if (a.info.id === b.info.id) {
    throw new Error(
      `playMatch: both agents have the same id "${a.info.id}"; a pair cannot be scored`,
    );
  }
  const records: GameRecord[] = [];
  options.pairs.forEach((pair, index) => {
    for (const game of [0, 1] as const) {
      records.push(
        playGame({
          format: options.format,
          seed: pair.seed,
          teams: pair.teams,
          agents: game === 0 ? { p1: a, p2: b } : { p1: b, p2: a },
          agentSeeds: {
            p1: agentSeed(pair.seed, 'p1', game),
            p2: agentSeed(pair.seed, 'p2', game),
          },
          provenance: options.provenance,
          pair: { index, game },
        }),
      );
    }
  });
  return records;
}
