import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { SideId } from '@battlelens/core';
import { tierSize } from '@battlelens/testkit';
import { LOOK_AHEAD_DEFAULTS, RULES, SCORES, decideRow, scoreTable } from '../src/choose.js';
import type { ScoreTable } from '../src/choose.js';
import { payoffTable } from '../src/table.js';
import type { CellOutcome, PayoffTable, PokemonOutcome } from '../src/table.js';
import { play } from './played.js';

const ruleNames = Object.keys(RULES);
const scoreNames = Object.keys(SCORES);

/** A table the rules can read: they use the row count and the scores only. */
function tableOf(scores: ScoreTable): PayoffTable {
  const rowCount = (scores[0] as readonly unknown[]).length;
  return {
    side: 'p1',
    rows: Array.from({ length: rowCount }, (_, slot) => ({ kind: 'switch' as const, slot })),
    samples: scores.map((s) => ({ sets: [], columns: [], cells: s.map(() => []) })),
  };
}

/** The row each rule plays on the three-way tie of the "same row" test at seed 7920 (pinned). */
const PINNED: Record<string, number> = { mean: 0, 'worst-case': 0, 'half-and-half': 0 };
const runs = tierSize({ smoke: 40, full: 400 });
const seeds = Array.from({ length: 20 }, (_, i) => i * 7919 + 1);

describe('rules', () => {
  it.each(ruleNames)('%s never plays a row that is lower than another in every column of every sample', (name) => {
    const rule = RULES[name] as (typeof RULES)[string];
    const score = fc.double({ min: -1, max: 1, noNaN: true });
    // Gaps down to the smallest positive double, so that a mean can round the difference away; the rule must still hold.
    const gap = fc.oneof(fc.double({ min: 5e-324, max: 1e-12, noNaN: true }), fc.double({ min: 1e-12, max: 1, noNaN: true }));
    const cellArb = fc.tuple(fc.array(score, { minLength: 4, maxLength: 4 }), gap);
    const sampleArb = fc.integer({ min: 1, max: 3 }).chain((columns) => fc.array(cellArb, { minLength: columns, maxLength: columns }));
    fc.assert(
      fc.property(fc.array(sampleArb, { minLength: 1, maxLength: 3 }), fc.nat({ max: 3 }), fc.nat({ max: 2 }), (samples, low, offset) => {
        const high = (low + 1 + offset) % 4;
        // scores[sample][row][column], four rows; row `low` is `gap` under row `high` in every cell.
        const scores: number[][][] = samples.map((columns) =>
          [0, 1, 2, 3].map((r) => columns.map(([values, g]) => (r === low ? (values[high] as number) - g : (values[r] as number)))),
        );
        const holds = scores.every((sample) => (sample[low] as number[]).every((v, c) => v < ((sample[high] as number[])[c] as number)));
        fc.pre(holds);
        const table = tableOf(scores);
        for (const seed of seeds) expect(rule(table, scores, seed)).not.toBe(low);
      }),
      { numRuns: runs },
    );
  });

  it.each(ruleNames)('%s gives the same row for the same table and seed', (name) => {
    const rule = RULES[name] as (typeof RULES)[string];
    const scores: ScoreTable = [[[0.5, 0.25], [0.5, 0.25], [0.5, 0.25]], [[0.1], [0.1], [0.1]]];
    const table = tableOf(scores);
    const rows = seeds.map((seed) => rule(table, scores, seed));
    expect(seeds.map((seed) => rule(table, scores, seed))).toEqual(rows);
    expect(rule(table, scores, 7920)).toBe(PINNED[name]);
    expect(new Set(rows).size).toBeGreaterThan(1);
  });

  it.each(ruleNames)('%s refuses a row with no column and a score that is not a finite number', (name) => {
    const rule = RULES[name] as (typeof RULES)[string];
    const empty: ScoreTable = [[[], []]];
    expect(() => rule(tableOf(empty), empty, 1)).toThrow(TypeError);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const scores: ScoreTable = [[[0.5], [bad]]];
      expect(() => rule(tableOf(scores), scores, 1)).toThrow(TypeError);
    }
  });

  it.each(ruleNames)('%s breaks a tie among equal rows, and only among them, with the seed', (name) => {
    const rule = RULES[name] as (typeof RULES)[string];
    const scores: ScoreTable = [[[0.5, 0.25], [0.9, 0.9], [0.5, 0.25], [0.9, 0.9]]];
    const table = tableOf(scores);
    const chosen = new Set(seeds.map((seed) => rule(table, scores, seed)));
    expect([...chosen].every((row) => row === 1 || row === 3)).toBe(true);
    expect(chosen.size).toBe(2);
  });

  it.each(ruleNames)('%s takes a table, the scores and a seed', (name) => {
    expect((RULES[name] as (typeof RULES)[string]).length).toBe(3);
  });

  it('worst-case and mean disagree on a table made for it', () => {
    // Row 0 scores 0.3 in both columns (mean and lowest 0.3); row 1 scores 1 and -0.1 (mean 0.45, lowest -0.1).
    const scores: ScoreTable = [[[0.3, 0.3], [1, -0.1]]];
    const table = tableOf(scores);
    expect(RULES.mean?.(table, scores, 1)).toBe(1);
    expect(RULES['worst-case']?.(table, scores, 1)).toBe(0);
  });

  it('a row is valued by the mean over samples of the mean (or lowest) over that sample\'s own columns', () => {
    // Sample 0 has one column, sample 1 has three.
    // Per-sample means: row 0 is (1 + 0) / 2 = 0.5, row 1 is (0 + 0.4) / 2 = 0.2. (Over all cells it would be 0.25 against 0.3.)
    const scores: ScoreTable = [[[1], [0]], [[0, 0, 0], [0.4, 0.4, 0.4]]];
    expect(RULES.mean?.(tableOf(scores), scores, 1)).toBe(0);
    const worst: ScoreTable = [[[1, 0], [0.4, 0.4]]];
    expect(RULES['half-and-half']?.(tableOf(worst), worst, 1)).toBe(1); // (0.5 + 0) / 2 = 0.25 against (0.4 + 0.4) / 2 = 0.4
  });
});

const pokemon = (hp: number, maxHp: number, fainted = false): PokemonOutcome => ({ name: 'x', hp, maxHp, status: '', fainted, active: false });
const teamArb = fc
  .array(fc.tuple(fc.integer({ min: 1, max: 400 }), fc.double({ min: 0, max: 1, noNaN: true }), fc.boolean()), { minLength: 1, maxLength: 6 })
  .map((items) => items.map(([maxHp, f, fainted]) => (fainted ? pokemon(0, maxHp, true) : pokemon(Math.max(1, Math.round(f * maxHp)), maxHp))));
const openArb: fc.Arbitrary<CellOutcome> = fc.record({
  refused: fc.constant(false as const),
  ended: fc.constant(false),
  winner: fc.constant(null),
  looking: teamArb,
  opposing: teamArb,
});

describe('scores', () => {
  it.each(scoreNames)('%s: a win is the highest score, a loss and a refused cell the lowest', (name) => {
    const score = SCORES[name] as (typeof SCORES)[string];
    const side: SideId = 'p2';
    const ended = (winner: SideId | 'tie', looking: PokemonOutcome[], opposing: PokemonOutcome[]): CellOutcome => ({
      refused: false,
      ended: true,
      winner,
      looking,
      opposing,
    });
    const win = score(ended('p2', [pokemon(1, 100)], [pokemon(0, 100, true)]), side);
    const loss = score(ended('p1', [pokemon(0, 100, true)], [pokemon(100, 100)]), side);
    const refused = score({ refused: true, reason: 'no' }, side);
    expect([win, loss, refused, score(ended('tie', [], []), side)]).toEqual([1, -1, -1, 0]);
    fc.assert(
      fc.property(openArb, (outcome) => {
        const value = score(outcome, side);
        expect(value).toBeGreaterThanOrEqual(loss);
        expect(value).toBeLessThanOrEqual(win);
        expect(value).toBeGreaterThanOrEqual(refused);
      }),
      { numRuns: runs },
    );
  });

  it('hp-difference is the HP fractions of the looking side minus the opposing side, over 6', () => {
    const cell: CellOutcome = {
      refused: false,
      ended: false,
      winner: null,
      looking: [pokemon(50, 100), pokemon(0, 100, true)],
      opposing: [pokemon(100, 100)],
    };
    expect(SCORES['hp-difference']?.(cell, 'p1')).toBeCloseTo((0.5 - 1) / 6, 12);
    expect(SCORES['hp-and-fainted']?.(cell, 'p1')).toBeCloseTo(((0.5 - 1) / 6 + 0.5 * (-1 / 6)) / 1.5, 12);
  });

  it('hp-and-fainted with a full own team against six fainted is 1, not above it', () => {
    const cell: CellOutcome = {
      refused: false,
      ended: false,
      winner: null,
      looking: Array.from({ length: 6 }, () => pokemon(100, 100)),
      opposing: Array.from({ length: 6 }, () => pokemon(0, 100, true)),
    };
    expect(SCORES['hp-and-fainted']?.(cell, 'p1')).toBeCloseTo(1, 12);
  });
});

describe('decideRow', () => {
  const positions = play(tierSize({ smoke: 2, full: 6 }), tierSize({ smoke: 30, full: 60 }));
  const position = positions.find((p) => p.view.requestKind === 'move' && p.view.legalActions.length >= 2);

  it('is payoffTable, scoreTable and the rule, with the same seed', { timeout: 120_000 }, () => {
    const { view, sets } = position as NonNullable<typeof position>;
    const seed = 4242;
    for (const rule of ruleNames) {
      const settings = { score: 'hp-difference', rule };
      const decided = decideRow(view, [sets, sets], settings, seed);
      const table = payoffTable(view, [sets, sets], {}, seed);
      const scores = scoreTable(table, SCORES['hp-difference'] as (typeof SCORES)[string]);
      expect(decided.table).toEqual(table);
      expect(decided.scores).toEqual(scores);
      expect(decided.row).toBe((RULES[rule] as (typeof RULES)[string])(table, scores, seed));
    }
  });

  it('an unknown score or rule is refused', () => {
    const { view, sets } = position as NonNullable<typeof position>;
    expect(() => decideRow(view, [sets], { score: 'nope', rule: 'mean' }, 1)).toThrow(TypeError);
    expect(() => decideRow(view, [sets], { score: 'hp-difference', rule: 'nope' }, 1)).toThrow(TypeError);
    expect(() => decideRow(view, [sets], { score: 'toString', rule: 'mean' }, 1)).toThrow(TypeError);
  });

  it('the defaults name a score and a rule that exist, and K is 8', () => {
    expect(LOOK_AHEAD_DEFAULTS).toEqual({ k: 8, score: 'hp-and-fainted', rule: 'half-and-half' });
    expect(SCORES[LOOK_AHEAD_DEFAULTS.score]).toBeDefined();
    expect(RULES[LOOK_AHEAD_DEFAULTS.rule]).toBeDefined();
  });
});
