import type { FormatId, Seed, SideId } from '@battlelens/core';
import { legalActions, reseed, restore, snapshot, statusOf, step, create } from '@battlelens/sim-adapter';
import type { BattleStatus, LegalAction, SimBattle } from '@battlelens/sim-adapter';
import { fixtureTeam, mulberry32, randomActions, randomPlayout, randomTeam, seed4 } from '@battlelens/testkit';

export type TeamsFor = (game: number) => Readonly<Record<SideId, string>>;

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function wrap(message: string, error: unknown): Error {
  return new Error(`${message}: ${asError(error).message}`, { cause: error });
}

/**
 * Teams for game number `game`: gen9ou alternates the OU_A and OU_B fixture teams between the sides
 * (odd game: p1 OU_A, p2 OU_B; even: swapped, as round 2 did); gen9randombattle draws both teams from
 * the format's own seeded generator via randomTeam. Any other format throws.
 */
export function teamsFor(format: FormatId): TeamsFor {
  if (format === 'gen9ou') {
    return (game) =>
      game % 2 === 1
        ? { p1: fixtureTeam('OU_A'), p2: fixtureTeam('OU_B') }
        : { p1: fixtureTeam('OU_B'), p2: fixtureTeam('OU_A') };
  }
  if (format === 'gen9randombattle') {
    return (game) => ({ p1: randomTeam(format, 2 * game + 1), p2: randomTeam(format, 2 * game + 2) });
  }
  throw new Error(`no team source for format ${format}; the benchmark covers gen9ou and gen9randombattle`);
}

export interface Position {
  readonly format: FormatId;
  readonly game: number;
  readonly decisions: number;
  readonly turn: number;
  /** Snapshots only ever cross as strings. */
  readonly snapshot: string;
}

export interface BuildPositionsOptions {
  readonly format: FormatId;
  readonly teams: TeamsFor;
  readonly count: number;
  readonly firstSeed: number;
}

export interface BuildPositionsResult {
  readonly record: { positions: Position[]; gamesTried: number };
  readonly errors: Error[];
}

/** Mid-game positions reached by seeded random play, kept only when both sides can act. */
export function buildPositions(options: BuildPositionsOptions): BuildPositionsResult {
  const { format, teams, count, firstSeed } = options;
  const positions: Position[] = [];
  const errors: Error[] = [];
  const maxGames = count * 20;
  let game = 0;
  for (; positions.length < count && game < maxGames; game++) {
    try {
      const battle = create({ format, seed: seed4(firstSeed + game), teams: teams(game) });
      const random = mulberry32(firstSeed + game + 1);
      const wanted = 5 + Math.floor(random() * 12);
      let decisions = 0;
      let status = statusOf(battle);
      while (decisions < wanted && !status.ended) {
        step(battle, randomActions(battle, random));
        decisions++;
        status = statusOf(battle);
      }
      if (status.ended) continue;
      const bothCanAct =
        legalActions(battle, 'p1', 'omniscient').length > 0 && legalActions(battle, 'p2', 'omniscient').length > 0;
      if (!bothCanAct) continue;
      positions.push({ format, game, decisions, turn: status.turn, snapshot: snapshot(battle) });
    } catch (error) {
      errors.push(wrap(`${format} game ${game} (seed ${firstSeed + game})`, error));
    }
  }
  if (positions.length < count) {
    errors.push(new Error(`${format}: wanted ${count} positions, found ${positions.length} in ${game} games`));
  }
  return { record: { positions, gamesTried: game }, errors };
}

export interface SnapshotRestoreEntry {
  position: number;
  snapshotChars: number;
  iterations: number;
  snapshotMs: number;
  restoreMs: number;
}

/** Times `iterations` snapshots and `iterations` restores of each position, each in one loop. */
export function measureSnapshotRestore(
  positions: readonly Position[],
  iterations: number,
): { record: { perPosition: SnapshotRestoreEntry[] }; errors: Error[] } {
  const perPosition: SnapshotRestoreEntry[] = [];
  const errors: Error[] = [];
  positions.forEach((position, index) => {
    try {
      const battle = restore(position.snapshot);
      const snapshotStart = performance.now();
      for (let i = 0; i < iterations; i++) snapshot(battle);
      const snapshotMs = performance.now() - snapshotStart;
      const restoreStart = performance.now();
      for (let i = 0; i < iterations; i++) restore(position.snapshot);
      const restoreMs = performance.now() - restoreStart;
      perPosition.push({ position: index, snapshotChars: position.snapshot.length, iterations, snapshotMs, restoreMs });
    } catch (error) {
      errors.push(wrap(`snapshot/restore of position ${index} (${position.format} game ${position.game})`, error));
    }
  });
  return { record: { perPosition }, errors };
}

export interface EvaluationEntry {
  position: number;
  p1Actions: number;
  p2Actions: number;
  /** Evaluations that completed. */
  evaluations: number;
  /** Evaluations that threw; their time is inside elapsedMs. */
  failed: number;
  elapsedMs: number;
}

/** One one-turn evaluation: restore, reseed, step one joint action, read the status. Nothing is scored. */
export function evaluateOnce(
  snapshotText: string,
  a: LegalAction,
  b: LegalAction,
  seed: Seed,
): { status: BattleStatus; battle: SimBattle } {
  const battle = restore(snapshotText);
  reseed(battle, seed);
  step(battle, { p1: a, p2: b });
  return { status: statusOf(battle), battle };
}

/**
 * Times one-turn evaluations: restore the position, reseed, step one joint action, read the status.
 * Every joint action is run under every seed. Nothing is scored.
 */
export function measureEvaluations(
  positions: readonly Position[],
  seedsPerJointAction: number,
): { record: { perPosition: EvaluationEntry[] }; errors: Error[] } {
  const perPosition: EvaluationEntry[] = [];
  const errors: Error[] = [];
  positions.forEach((position, index) => {
    let p1: LegalAction[];
    let p2: LegalAction[];
    try {
      const battle = restore(position.snapshot);
      p1 = legalActions(battle, 'p1', 'omniscient');
      p2 = legalActions(battle, 'p2', 'omniscient');
    } catch (error) {
      errors.push(wrap(`listing actions of position ${index} (${position.format} game ${position.game})`, error));
      return;
    }
    if (p1.length === 0 || p2.length === 0) {
      errors.push(
        new Error(
          `position ${index} (${position.format} game ${position.game}) has no legal action for ${p1.length === 0 ? 'p1' : 'p2'}`,
        ),
      );
      perPosition.push({ position: index, p1Actions: p1.length, p2Actions: p2.length, evaluations: 0, failed: 0, elapsedMs: 0 });
      return;
    }
    const seeds = Array.from({ length: seedsPerJointAction }, (_, s) => seed4(90000 + s * 13));
    const failures: { a: LegalAction; b: LegalAction; s: number; error: unknown }[] = [];
    let evaluations = 0;
    const start = performance.now();
    for (const a of p1) {
      for (const b of p2) {
        for (let s = 0; s < seeds.length; s++) {
          try {
            evaluateOnce(position.snapshot, a, b, seeds[s] as Seed);
            evaluations++;
          } catch (error) {
            failures.push({ a, b, s, error });
          }
        }
      }
    }
    const elapsedMs = performance.now() - start;
    for (const { a, b, s, error } of failures) {
      errors.push(
        wrap(`evaluation at position ${index}, p1 ${JSON.stringify(a)}, p2 ${JSON.stringify(b)}, seed number ${s}`, error),
      );
    }
    perPosition.push({
      position: index,
      p1Actions: p1.length,
      p2Actions: p2.length,
      evaluations,
      failed: failures.length,
      elapsedMs,
    });
  });
  return { record: { perPosition }, errors };
}

export interface MeasurePlayoutsOptions {
  readonly format: FormatId;
  readonly teams: TeamsFor;
  readonly seeds: readonly number[];
}

/**
 * Runs one seeded random playout per seed. Teams are chosen before the timer starts, so only the
 * playouts are timed. A playout with any error, or whose teams could not be chosen, counts in
 * `failed` only.
 */
export function measurePlayouts(options: MeasurePlayoutsOptions): {
  record: { playouts: number; failed: number; ended: number; decisions: number; turns: number; elapsedMs: number };
  errors: Error[];
} {
  const { format, teams, seeds } = options;
  const errors: Error[] = [];
  const ready: { seed: number; teams: Readonly<Record<SideId, string>> }[] = [];
  let failed = 0;
  for (const seed of seeds) {
    try {
      ready.push({ seed, teams: teams(seed) });
    } catch (error) {
      failed++;
      errors.push(wrap(`${format} seed ${seed}: choosing teams failed`, error));
    }
  }
  let playouts = 0;
  let ended = 0;
  let decisions = 0;
  let turns = 0;
  const failures: { seed: number; errors: readonly Error[] }[] = [];
  const start = performance.now();
  for (const { seed, teams: teamPair } of ready) {
    const result = randomPlayout({ format, teams: teamPair, seedNumber: seed });
    if (result.errors.length > 0) {
      failures.push({ seed, errors: result.errors });
      continue;
    }
    playouts++;
    if (result.record.ended) ended++;
    decisions += result.record.decisions;
    turns += result.record.turns;
  }
  const elapsedMs = performance.now() - start;
  for (const failure of failures) {
    failed++;
    for (const error of failure.errors) errors.push(wrap(`${format} seed ${failure.seed}`, error));
  }
  return { record: { playouts, failed, ended, decisions, turns, elapsedMs }, errors };
}
