import { mulberry32 } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { CompromiseReason, GameRecord } from './record.js';

export interface PairStatistics {
  readonly agent: string;
  readonly opponent: string;
  readonly pairs: {
    readonly played: number;
    readonly complete: number;
    readonly incomplete: number;
  };
  readonly compromisedGames: Readonly<Partial<Record<CompromiseReason, number>>>;
  /** Null with no complete pair. */
  readonly meanPairScore: number | null;
  /** Null with no complete pair. */
  readonly interval: {
    readonly level: 0.95;
    readonly low: number;
    readonly high: number;
    readonly resamples: 10000;
    readonly seed: number;
  } | null;
  readonly pairScores: Readonly<Record<'0' | '0.25' | '0.5' | '0.75' | '1', number>>;
}

const RESAMPLES = 10000;
const LOW_INDEX = 249;
const HIGH_INDEX = 9749;

type ScoreKey = '0' | '0.25' | '0.5' | '0.75' | '1';

function sideOf(record: GameRecord, id: string): SideId {
  return record.agents.p1.id === id ? 'p1' : 'p2';
}

function gameScore(record: GameRecord, id: string): number {
  const winner = record.result.winner;
  if (winner === 'tie') return 0.5;
  return winner === sideOf(record, id) ? 1 : 0;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Scores agent `options.agent` against its opponent over the pairs in `records` (spec 6.10).
 * Every record is checked before anything is computed; a malformed set throws a TypeError.
 */
export function pairStatistics(
  records: readonly GameRecord[],
  options: { readonly agent: string; readonly bootstrapSeed: number },
): PairStatistics {
  if (!Number.isInteger(options.bootstrapSeed)) {
    throw new TypeError(
      `pairStatistics: bootstrapSeed must be an integer, got ${String(options.bootstrapSeed)}`,
    );
  }
  const byPair = new Map<number, GameRecord[]>();
  const ids = new Set<string>();
  for (const record of records) {
    if (record.pair === null) {
      throw new TypeError('pairStatistics: a record has no pair');
    }
    const list = byPair.get(record.pair.index) ?? [];
    list.push(record);
    byPair.set(record.pair.index, list);
    ids.add(record.agents.p1.id);
    ids.add(record.agents.p2.id);
  }
  if (ids.size > 2) {
    throw new TypeError(`pairStatistics: the records name ${ids.size} agent ids, not two`);
  }
  if (!ids.has(options.agent)) {
    throw new TypeError(`pairStatistics: agent "${options.agent}" is not in the records`);
  }
  const opponent = [...ids].find((id) => id !== options.agent);
  if (opponent === undefined) {
    throw new TypeError('pairStatistics: the records name only one agent id');
  }

  const pairs: (readonly [GameRecord, GameRecord])[] = [];
  for (const [index, list] of byPair) {
    const game0 = list.find((r) => r.pair?.game === 0);
    const game1 = list.find((r) => r.pair?.game === 1);
    if (list.length !== 2 || game0 === undefined || game1 === undefined) {
      throw new TypeError(
        `pairStatistics: pair ${index} has ${list.length} records, not one game 0 and one game 1`,
      );
    }
    if (
      game0.agents.p1.id === game0.agents.p2.id ||
      game0.agents.p1.id !== game1.agents.p2.id ||
      game0.agents.p2.id !== game1.agents.p1.id
    ) {
      throw new TypeError(
        `pairStatistics: pair ${index} does not have the same two agents on opposite sides`,
      );
    }
    if (
      game0.format !== game1.format ||
      !sameValue(game0.seed, game1.seed) ||
      !sameValue(game0.teams, game1.teams)
    ) {
      throw new TypeError(
        `pairStatistics: the two games of pair ${index} differ in format, seed or teams`,
      );
    }
    for (const game of [game0, game1]) {
      const winner = game.result.winner;
      if (
        game.compromised === null &&
        (!game.result.ended || (winner !== 'p1' && winner !== 'p2' && winner !== 'tie'))
      ) {
        throw new TypeError(
          `pairStatistics: pair ${index} game ${game.pair?.game} is not compromised but has ` +
            `no result (ended ${game.result.ended}, winner ${String(winner)})`,
        );
      }
    }
    pairs.push([game0, game1]);
  }

  const compromisedGames: Partial<Record<CompromiseReason, number>> = {};
  const scores: number[] = [];
  const pairScores: Record<ScoreKey, number> = { '0': 0, '0.25': 0, '0.5': 0, '0.75': 0, '1': 0 };
  for (const [game0, game1] of pairs) {
    let complete = true;
    for (const game of [game0, game1]) {
      if (game.compromised !== null) {
        complete = false;
        const reason = game.compromised.reason;
        compromisedGames[reason] = (compromisedGames[reason] ?? 0) + 1;
      }
    }
    if (!complete) continue;
    const score = (gameScore(game0, options.agent) + gameScore(game1, options.agent)) / 2;
    scores.push(score);
    pairScores[String(score) as ScoreKey] += 1;
  }

  const base = {
    agent: options.agent,
    opponent,
    pairs: {
      played: pairs.length,
      complete: scores.length,
      incomplete: pairs.length - scores.length,
    },
    compromisedGames,
    pairScores,
  };
  if (scores.length === 0) return { ...base, meanPairScore: null, interval: null };

  const n = scores.length;
  const mean = (values: readonly number[]): number =>
    values.reduce((sum, v) => sum + v, 0) / values.length;
  const random = mulberry32(options.bootstrapSeed);
  const means: number[] = [];
  for (let r = 0; r < RESAMPLES; r += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += scores[Math.floor(random() * n)]!;
    means.push(sum / n);
  }
  means.sort((a, b) => a - b);
  return {
    ...base,
    meanPairScore: mean(scores),
    interval: {
      level: 0.95,
      low: means[LOW_INDEX]!,
      high: means[HIGH_INDEX]!,
      resamples: RESAMPLES,
      seed: options.bootstrapSeed,
    },
  };
}
