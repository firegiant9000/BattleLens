import { createHash } from 'node:crypto';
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
  /** Exactly 32 lowercase hex characters (128 bits); keys the agents' seeds. Never given to an agent. */
  readonly salt: string;
  /** The number recorded for the first pair of `pairs`: pair `i` is recorded as `firstPair + i`. 0 when left out. */
  readonly firstPair?: number;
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

/**
 * The seed of the agent on `side` in game `game` of a pair: a 32-bit unsigned integer, the first 4 bytes
 * (big-endian) of SHA-256 over `${salt}:${seed}:${side}:${game}`.
 *
 * Why a salted hash: an agent is handed its own seed, and the battle seeds of a suite are public and easy to
 * enumerate. With an unsalted or invertible derivation the agent could match its seed against them and so
 * compute the battle seed (the simulator's rolls) and the opponent's team seed. The salt is random per run,
 * recorded in the run's manifest, and never handed to an agent (it is not in `GameStart`), so the agent's
 * seed tells it nothing about the battle seed or the team seeds.
 */
export function agentSeed(salt: string, seed: Seed, side: SideId, game: 0 | 1): number {
  const digest = createHash('sha256').update(`${salt}:${seed.join(',')}:${side}:${game}`, 'utf8').digest();
  return digest.readUInt32BE(0);
}

/** Whether `value` is a salt `playMatch` takes: exactly 32 lowercase hex characters (128 bits). */
export function isSalt(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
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
  if (!isSalt(options.salt)) {
    throw new Error('playMatch: the salt must be exactly 32 lowercase hex characters');
  }
  const { salt } = options;
  const first = options.firstPair ?? 0;
  if (!Number.isSafeInteger(first) || first < 0) {
    throw new RangeError(`playMatch: firstPair must be a non-negative whole number, got ${String(first)}`);
  }
  // The four agent seeds of a pair must differ (a collision is about 1 in 1e9); checked before anything is played.
  options.pairs.forEach((pair, index) => {
    const seeds = ([0, 1] as const).flatMap((game) => [agentSeed(salt, pair.seed, 'p1', game), agentSeed(salt, pair.seed, 'p2', game)]);
    if (new Set(seeds).size !== 4) {
      throw new Error(`playMatch: pair ${index}: the four agent seeds are not all different; use another salt`);
    }
  });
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
              p1: agentSeed(salt, pair.seed, 'p1', game),
              p2: agentSeed(salt, pair.seed, 'p2', game),
            },
            provenance: options.provenance,
            pair: { index: first + index, game },
          }),
        );
      } catch (error) {
        throw new MatchError(first + index, game, records, error);
      }
    }
  });
  return records;
}
