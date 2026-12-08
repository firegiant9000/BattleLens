import { describe, expect, it } from 'vitest';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { FORMAT } from '../suites/baseline/suite.js';
import { MAX_PAIRS, SEED_BASES, SET_TABLE_SEED_BASE, pairsFor } from '../suites/shared/seeds.js';

const SET_TABLE_SIZE = 200_000;

describe('seed ranges', () => {
  it('pair k of each range has the seeds of spec 6.11', () => {
    const { pairs, seeds } = pairsFor(FORMAT, 'tuning', 3);
    expect(pairs[2]!.seed).toEqual(seed4(3_000_002));
    expect(seeds.battle).toEqual([3_000_000, 3_000_001, 3_000_002].map(seed4));
    expect(seeds.teams).toEqual([4_000_000, 4_000_001, 4_000_002, 4_000_003, 4_000_004, 4_000_005].map(seed4));
    expect(pairs[2]!.teams.p2).toEqual({ packed: generateTeam(FORMAT, seed4(4_000_005)), source: { kind: 'generated', seed: seed4(4_000_005) } });
  });

  it('no two ranges overlap, and none reaches the set table\'s seeds', () => {
    const intervals: [string, number, number][] = [];
    for (const [name, base] of Object.entries(SEED_BASES)) {
      intervals.push([`${name} battle`, base.battle, base.battle + MAX_PAIRS]);
      intervals.push([`${name} teams`, base.teams, base.teams + 2 * MAX_PAIRS]);
    }
    intervals.push(['set table', SET_TABLE_SEED_BASE, SET_TABLE_SEED_BASE + SET_TABLE_SIZE]);
    const overlapping: string[] = [];
    for (let i = 0; i < intervals.length; i++) {
      for (let j = i + 1; j < intervals.length; j++) {
        const [nameA, startA, endA] = intervals[i]!;
        const [nameB, startB, endB] = intervals[j]!;
        if (startA < endB && startB < endA) overlapping.push(`${nameA} overlaps ${nameB}`);
      }
    }
    expect(overlapping).toEqual([]);
  });

  it('the baseline range gives the pairs the baseline suite plays', () => {
    const { pairs, seeds } = pairsFor(FORMAT, 'baseline', 2);
    expect(pairs[0]!.seed).toEqual(seed4(1_000_000));
    expect(seeds.teams[0]).toEqual(seed4(2_000_000));
    expect(seeds.teams[1]).toEqual(seed4(2_000_001));
    expect(pairs[0]!.teams.p1).toEqual({ packed: generateTeam(FORMAT, seed4(2_000_000)), source: { kind: 'generated', seed: seed4(2_000_000) } });
    expect(pairs[0]!.teams.p2).toEqual({ packed: generateTeam(FORMAT, seed4(2_000_001)), source: { kind: 'generated', seed: seed4(2_000_001) } });
    expect(pairs[1]!.teams.p1.source).toEqual({ kind: 'generated', seed: seed4(2_000_002) });
    expect(seeds.battle).toEqual([seed4(1_000_000), seed4(1_000_001)]);
  });

  it('refuses a count of 0 or above MAX_PAIRS', () => {
    for (const count of [0, -1, 1.5, NaN, MAX_PAIRS + 1]) {
      expect(() => pairsFor(FORMAT, 'baseline', count)).toThrow(RangeError);
    }
  });
});
