import type { FormatId, Seed, SideId } from '@battlelens/core';
import { messageOf, playGame } from './game.js';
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

/**
 * Thrown by `playMatch` when `playGame` throws (a configuration error: a bad team, an agent whose start
 * throws, a bad agent seed). It names the pair and game, keeps the original error as `cause`, and holds the
 * records of the games completed before the failure, in order, so a caller does not lose them.
 */
export class MatchError extends Error {
  readonly pair: number;
  readonly game: 0 | 1;
  readonly records: readonly GameRecord[];

  constructor(pair: number, game: 0 | 1, records: readonly GameRecord[], cause: unknown) {
    super(`playMatch: pair ${pair} game ${game}: ${messageOf(cause)}`, { cause });
    this.name = 'MatchError';
    this.pair = pair;
    this.game = game;
    this.records = [...records];
  }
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
      try {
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
      } catch (error) {
        throw new MatchError(index, game, records, error);
      }
    }
  });
  return records;
}
