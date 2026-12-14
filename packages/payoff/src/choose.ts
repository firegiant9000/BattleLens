import { mulberry32 } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import type { PositionSet } from '@battlelens/sim-adapter';
import { payoffTable } from './table.js';
import type { CellOutcome, PayoffTable, PokemonOutcome } from './table.js';

/** [sample][row][column] */
export type ScoreTable = readonly (readonly (readonly number[])[])[];

/**
 * A number from an outcome, for the side that looked ahead (`side`, the table's side). Written down; no learned part.
 * A cell does not say which side looked, so the side is the second argument; `scoreTable` passes it.
 */
export type CellScore = (outcome: CellOutcome, side: SideId) => number;

/** The row to play, from a table, its scores and a seed. It is given nothing else. */
export type Rule = (table: PayoffTable, scores: ScoreTable, seed: number) => number;

export interface LookAheadSettings {
  readonly k: number;
  readonly score: string;
  readonly rule: string;
}

// Rulings (each applies to both scores):
// - An HP fraction is hp / maxHp; a fainted Pokémon counts 0.
// - A win is 1, a loss and a refused cell are -1, a tie is 0.
// - `hp-and-fainted` as written (hp difference plus half the fainted difference, each over 6) can exceed 1 without a win: a full
//   own team against six fainted gives 1 + 0.5. Its value while the battle has not ended is therefore the written sum divided
//   by 1.5, which keeps the order of non-ended outcomes and keeps the value within [-1, 1].
// - "A win is the highest score" means: a win scores at least as much as any outcome, and a loss or a refused cell at most as
//   much. A dead end (`ended: false` with every opposing Pokémon in the outcome fainted) may reach 1.
const TEAM = 6;

function fraction(p: PokemonOutcome): number {
  return p.fainted ? 0 : p.hp / p.maxHp;
}

function total(team: readonly PokemonOutcome[]): number {
  return team.reduce((sum, p) => sum + fraction(p), 0);
}

function faintedCount(team: readonly PokemonOutcome[]): number {
  return team.filter((p) => p.fainted).length;
}

/** 1 for a win, -1 for a loss or a refused cell, 0 for a tie; null while nothing has been decided. */
function decided(outcome: CellOutcome, side: SideId): number | null {
  if (outcome.refused) return -1;
  if (outcome.winner === 'tie') return 0;
  if (outcome.winner === null) return null;
  return outcome.winner === side ? 1 : -1;
}

const hpDifference: CellScore = (outcome, side) => {
  const result = decided(outcome, side);
  if (result !== null) return result;
  if (outcome.refused) return -1;
  return (total(outcome.looking) - total(outcome.opposing)) / TEAM;
};

const hpAndFainted: CellScore = (outcome, side) => {
  const result = decided(outcome, side);
  if (result !== null) return result;
  if (outcome.refused) return -1;
  const hp = (total(outcome.looking) - total(outcome.opposing)) / TEAM;
  const fainted = 0.5 * ((faintedCount(outcome.opposing) - faintedCount(outcome.looking)) / TEAM);
  return (hp + fainted) / 1.5;
};

export const SCORES: Readonly<Record<string, CellScore>> = {
  'hp-difference': hpDifference,
  'hp-and-fainted': hpAndFainted,
};

function mean(values: readonly number[]): number {
  if (values.length === 0) throw new TypeError('a sample has no column to score');
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** The mean over samples of `perSample(that sample's scores for the row)`; columns may differ in number per sample. */
function overSamples(scores: ScoreTable, row: number, perSample: (columns: readonly number[]) => number): number {
  return mean(scores.map((sample) => perSample(sample[row] as readonly number[])));
}

const meanValue = (scores: ScoreTable, row: number): number => overSamples(scores, row, mean);
const worstValue = (scores: ScoreTable, row: number): number => overSamples(scores, row, (columns) => Math.min(...columns));

/** True when `row` is lower than `other` in every column of every sample. */
function dominated(scores: ScoreTable, row: number, other: number): boolean {
  return scores.every((sample) => (sample[row] as readonly number[]).every((v, c) => v < ((sample[other] as readonly number[])[c] as number)));
}

/**
 * Plays a row with the highest value. A row lower than another in every column of every sample is never played, whatever
 * rounding does to its mean (so the guarantee is exact in floating point). The rest tie only on exactly equal values; a tie
 * is broken by one draw of mulberry32(seed).
 */
function pick(table: PayoffTable, scores: ScoreTable, seed: number, value: (scores: ScoreTable, row: number) => number): number {
  const rowCount = table.rows.length;
  for (const sample of scores) {
    for (let r = 0; r < rowCount; r++) {
      const columns = sample[r];
      if (columns === undefined || columns.length === 0) throw new TypeError(`row ${r} has no column to score in a sample`);
      for (const v of columns) if (!Number.isFinite(v)) throw new TypeError(`a score is not a finite number: ${String(v)}`);
    }
  }
  const candidates: number[] = [];
  for (let r = 0; r < rowCount; r++) {
    let beaten = false;
    for (let o = 0; o < rowCount && !beaten; o++) beaten = o !== r && dominated(scores, r, o);
    if (!beaten) candidates.push(r);
  }
  const values = candidates.map((r) => value(scores, r));
  const best = Math.max(...values);
  const ties = candidates.filter((_, i) => values[i] === best);
  return ties[Math.floor(mulberry32(seed)() * ties.length)] as number;
}

export const RULES: Readonly<Record<string, Rule>> = {
  mean: (table, scores, seed) => pick(table, scores, seed, meanValue),
  'worst-case': (table, scores, seed) => pick(table, scores, seed, worstValue),
  'half-and-half': (table, scores, seed) =>
    pick(table, scores, seed, (s, row) => (meanValue(s, row) + worstValue(s, row)) / 2),
};

/** Decision 0043 sets K = 8; decision 0044 sets the score and the rule, chosen on the tuning seeds. */
export const LOOK_AHEAD_DEFAULTS: LookAheadSettings = { k: 8, score: 'hp-and-fainted', rule: 'half-and-half' };

export function scoreTable(table: PayoffTable, score: CellScore): ScoreTable {
  return table.samples.map((sample) => sample.cells.map((row) => row.map((outcome) => score(outcome, table.side))));
}

function named<T>(registry: Readonly<Record<string, T>>, kind: string, name: string): T {
  if (!Object.hasOwn(registry, name)) throw new TypeError(`unknown ${kind} '${name}'; known: ${Object.keys(registry).join(', ')}`);
  return registry[name] as T;
}

/** payoffTable, then the named score, then the named rule. An unknown name is a TypeError. */
export function decideRow(
  view: PlayerView,
  samples: readonly (readonly PositionSet[])[],
  settings: Pick<LookAheadSettings, 'score' | 'rule'>,
  seed: number,
): { readonly table: PayoffTable; readonly scores: ScoreTable; readonly row: number } {
  const score = named(SCORES, 'score', settings.score);
  const rule = named(RULES, 'rule', settings.rule);
  const table = payoffTable(view, samples, {}, seed);
  const scores = scoreTable(table, score);
  return { table, scores, row: rule(table, scores, seed) };
}
