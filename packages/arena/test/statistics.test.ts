import { mulberry32, toFormatId } from '@battlelens/core';
import type { SideId } from '@battlelens/core';
import { describe, expect, it } from 'vitest';
import { pairStatistics } from '../src/index.js';
import type { CompromiseReason, GameRecord, RecordAgent } from '../src/index.js';
import { PROVENANCE } from './helpers.js';

type Winner = SideId | 'tie' | null;

function agent(id: string): RecordAgent {
  return { kind: 'player', id, version: '1', settings: {}, datasets: [], seed: 1 };
}

/** Agent 'a' is p1 in game 0 and p2 in game 1; its opponent is 'b'. `winner` is by side. */
function fake(
  index: number,
  game: 0 | 1,
  winner: Winner,
  compromised?: CompromiseReason,
  side: SideId | null = null,
): GameRecord {
  const ids: readonly [string, string] = game === 0 ? ['a', 'b'] : ['b', 'a'];
  return {
    schema: 1,
    label: 'player',
    format: toFormatId('gen9ou'),
    seed: [index, 2, 3, 4],
    teams: {
      p1: { packed: `team-one-${index}`, source: { kind: 'fixture', id: 'OU_A' } },
      p2: { packed: `team-two-${index}`, source: { kind: 'fixture', id: 'OU_B' } },
    },
    agents: { p1: agent(ids[0]), p2: agent(ids[1]) },
    pair: { index, game },
    events: [],
    result: { ended: compromised === undefined, winner, turns: 5 },
    logHash: 'x',
    compromised:
      compromised === undefined
        ? null
        : { reason: compromised, side, message: 'm', detail: null },
    provenance: PROVENANCE,
  };
}

/** One pair where agent 'a' scores `first` in game 0 and `second` in game 1 (W, T or L). */
function pair(index: number, first: 'W' | 'T' | 'L', second: 'W' | 'T' | 'L'): GameRecord[] {
  const g0: Winner = first === 'W' ? 'p1' : first === 'T' ? 'tie' : 'p2';
  const g1: Winner = second === 'W' ? 'p2' : second === 'T' ? 'tie' : 'p1';
  return [fake(index, 0, g0), fake(index, 1, g1)];
}

/** The record with the agent `id` (wherever it sits) changed by `patch`. */
function withAgent(record: GameRecord, id: string, patch: Partial<RecordAgent>): GameRecord {
  const side: SideId = record.agents.p1.id === id ? 'p1' : 'p2';
  return { ...record, agents: { ...record.agents, [side]: { ...record.agents[side], ...patch } } };
}

const options = { agent: 'a', bootstrapSeed: 1 };

describe('pairStatistics', () => {
  it('scores pairs, not games', () => {
    const records = [
      ...pair(0, 'W', 'W'),
      ...pair(1, 'W', 'W'),
      ...pair(2, 'W', 'L'),
      ...pair(3, 'L', 'L'),
    ];
    const s = pairStatistics(records, options);
    expect(s.agent).toBe('a');
    expect(s.opponent).toBe('b');
    expect(s.meanPairScore).toBe(0.625);
    expect(s.pairs).toEqual({ played: 4, complete: 4, incomplete: 0 });
    expect(s.compromisedGames).toEqual({});
    expect(s.pairScores).toEqual({ '0': 1, '0.25': 0, '0.5': 1, '0.75': 0, '1': 2 });
    expect(s.interval!.low).toBeLessThanOrEqual(0.625);
    expect(s.interval!.high).toBeGreaterThanOrEqual(0.625);
    expect(s.interval).toMatchObject({ level: 0.95, resamples: 10000, seed: 1 });
  });

  it('takes the opponent from the records whichever agent is asked about', () => {
    const s = pairStatistics(pair(0, 'W', 'W'), { agent: 'b', bootstrapSeed: 1 });
    expect(s.opponent).toBe('a');
    expect(s.meanPairScore).toBe(0);
  });

  it('a tie is half a game', () => {
    const s = pairStatistics(pair(0, 'W', 'T'), options);
    expect(s.meanPairScore).toBe(0.75);
    expect(s.pairScores['0.75']).toBe(1);
  });

  it('leaves a pair with a compromised game out and counts it', () => {
    const records = [
      ...pair(0, 'W', 'W'),
      [fake(1, 0, 'p1'), fake(1, 1, null, 'agent-error')],
      ...pair(2, 'L', 'L'),
    ].flat();
    const s = pairStatistics(records, options);
    expect(s.pairs).toEqual({ played: 3, complete: 2, incomplete: 1 });
    expect(s.compromisedGames).toEqual({ 'agent-error': 1 });
    expect(s.compromisedBy).toEqual({ agent: 0, opponent: 0, arena: 1 });
    expect(s.meanPairScore).toBe(0.5);
    expect(s.pairScores).toEqual({ '0': 1, '0.25': 0, '0.5': 0, '0.75': 0, '1': 1 });
  });

  it('counts every compromised game, by reason', () => {
    const records = [
      fake(0, 0, null, 'agent-error'),
      fake(0, 1, null, 'choice-refused'),
      fake(1, 0, null, 'agent-error'),
      fake(1, 1, 'p2'),
    ];
    const s = pairStatistics(records, options);
    expect(s.pairs).toEqual({ played: 2, complete: 0, incomplete: 2 });
    expect(s.compromisedGames).toEqual({ 'agent-error': 2, 'choice-refused': 1 });
    expect(s.compromisedBy).toEqual({ agent: 0, opponent: 0, arena: 3 });
  });

  it('counts compromised games by whose side it was, through the agent id', () => {
    const records = [
      // game 1: agent 'a' is p2, so p2 is the agent and p1 the opponent
      fake(0, 0, null, 'agent-error', 'p1'),
      fake(0, 1, null, 'agent-error', 'p2'),
      fake(1, 0, null, 'choice-refused', 'p2'),
      fake(1, 1, null, 'choice-refused', 'p1'),
      fake(2, 0, null, 'simulator-error'),
      fake(2, 1, 'p1'),
    ];
    const s = pairStatistics(records, options);
    expect(s.compromisedBy).toEqual({ agent: 2, opponent: 2, arena: 1 });
    const total = Object.values(s.compromisedGames).reduce((x, y) => x + y, 0);
    expect(total).toBe(5);
    const swapped = pairStatistics(records, { agent: 'b', bootstrapSeed: 1 });
    expect(swapped.compromisedBy).toEqual({ agent: 2, opponent: 2, arena: 1 });
  });

  it('does not depend on the order of the records', () => {
    const records = [...pair(0, 'W', 'W'), ...pair(1, 'L', 'T'), ...pair(2, 'T', 'T')];
    expect(pairStatistics([...records].reverse(), options)).toEqual(
      pairStatistics(records, options),
    );
  });

  const outcomes = ['W', 'T', 'L'] as const;
  // 45 pairs cycling through every combination of two game outcomes, with varied scores
  const varied = Array.from({ length: 45 }, (_, i) =>
    pair(i, outcomes[i % 3]!, outcomes[(Math.floor(i / 3) + (i % 5)) % 3]!),
  ).flat();

  it('the same seed gives the same interval, and a different seed may not', () => {
    const first = pairStatistics(varied, { agent: 'a', bootstrapSeed: 7 });
    expect(pairStatistics(varied, { agent: 'a', bootstrapSeed: 7 })).toEqual(first);
    const others = Array.from({ length: 20 }, (_, i) => 8 + i).map((bootstrapSeed) =>
      pairStatistics(varied, { agent: 'a', bootstrapSeed }).interval,
    );
    const differs = others.some(
      (i) => i!.low !== first.interval!.low || i!.high !== first.interval!.high,
    );
    expect(differs).toBe(true);
    expect(others[0]!.seed).toBe(8);
  });

  it('all pairs won gives the interval [1, 1]', () => {
    const s = pairStatistics([...pair(0, 'W', 'W'), ...pair(1, 'W', 'W')], options);
    expect(s.interval!.low).toBe(1);
    expect(s.interval!.high).toBe(1);
  });

  it('no complete pair gives no statistic', () => {
    const s = pairStatistics([fake(0, 0, null, 'simulator-error'), fake(0, 1, 'p1')], options);
    expect(s.meanPairScore).toBeNull();
    expect(s.interval).toBeNull();
    expect(s.pairs).toEqual({ played: 1, complete: 0, incomplete: 1 });
  });

  it('no records at all gives no statistic', () => {
    expect(() => pairStatistics([], options)).toThrow(TypeError);
  });

  const mismatchedSeed = (): GameRecord[] => [
    fake(0, 0, 'p1'),
    { ...fake(0, 1, 'p1'), seed: [9, 9, 9, 9] },
  ];
  const sameSides = (): GameRecord[] => {
    const g1 = fake(0, 1, 'p1');
    return [fake(0, 0, 'p1'), { ...g1, agents: { p1: agent('a'), p2: agent('b') } }];
  };
  const threeIds = (): GameRecord[] => {
    const g1 = fake(0, 1, 'p1');
    return [
      ...pair(1, 'W', 'W'),
      fake(0, 0, 'p1'),
      { ...g1, agents: { p1: agent('c'), p2: agent('a') } },
    ];
  };

  const twoGameZero = (): GameRecord[] => [fake(0, 0, 'p1'), fake(0, 0, 'p2')];
  const sameAgentBothSides = (): GameRecord[] => {
    const both = { p1: agent('a'), p2: agent('a') };
    return [
      ...pair(1, 'W', 'W'),
      { ...fake(0, 0, 'p1'), agents: both },
      { ...fake(0, 1, 'p1'), agents: both },
    ];
  };

  it.each<[string, () => GameRecord[], string, number, RegExp]>([
    ['a record without a pair', () => [{ ...fake(0, 0, 'p1'), pair: null }], 'a', 1, /has no pair/],
    ['a pair with one game', () => [fake(0, 0, 'p1')], 'a', 1, /pair 0 has 1 records/],
    [
      'a pair with three games',
      () => [...pair(0, 'W', 'W'), fake(0, 0, 'p1')],
      'a',
      1,
      /pair 0 has 3 records/,
    ],
    ['a pair with two game-0 records', twoGameZero, 'a', 1, /pair 0 has 2 records/],
    [
      'two games of a pair with the agents on the same sides',
      sameSides,
      'a',
      1,
      /pair 0 does not have the same two agents on opposite sides/,
    ],
    [
      'a pair whose two games name the same agent on both sides',
      sameAgentBothSides,
      'a',
      1,
      /pair 0 does not have the same two agents on opposite sides/,
    ],
    ['an agent id that is not in the records', () => pair(0, 'W', 'W'), 'z', 1, /"z" is not in/],
    ['three agent ids', threeIds, 'a', 1, /3 agent ids/],
    [
      'two games of a pair from different matches',
      mismatchedSeed,
      'a',
      1,
      /pair 0 differ in format, seed or teams/,
    ],
    [
      'an uncompromised game without a winner',
      () => [fake(0, 0, null), fake(0, 1, 'p1')],
      'a',
      1,
      /pair 0 game 0 is not compromised but has no result/,
    ],
    [
      'an uncompromised game that has not ended',
      () => [
        { ...fake(0, 0, 'p1'), result: { ended: false, winner: 'p1', turns: 1 } },
        fake(0, 1, 'p1'),
      ],
      'a',
      1,
      /pair 0 game 0 is not compromised but has no result/,
    ],
    [
      'records of two formats',
      () => [
        ...pair(0, 'W', 'W'),
        ...pair(1, 'W', 'W').map((r) => ({ ...r, format: toFormatId('gen9ubers') })),
      ],
      'a',
      1,
      /two formats.*gen9ou.*gen9ubers/,
    ],
    [
      'an agent with two versions',
      () => [
        ...pair(0, 'W', 'W'),
        ...pair(1, 'W', 'W').map((r) => withAgent(r, 'a', { version: '2' })),
      ],
      'a',
      1,
      /agent "a" differs.*pair 0 and pair 1/,
    ],
    [
      'an agent with different settings in the two games of a pair',
      () => {
        const [g0, g1] = pair(0, 'W', 'W');
        return [g0!, withAgent(g1!, 'a', { settings: { depth: 2 } })];
      },
      'a',
      1,
      /agent "a" differs/,
    ],
    ['a bootstrap seed of -1', () => pair(0, 'W', 'W'), 'a', -1, /bootstrapSeed.*-1/],
    [
      'a bootstrap seed of 2^32',
      () => pair(0, 'W', 'W'),
      'a',
      4294967296,
      /bootstrapSeed.*4294967296/,
    ],
    ['a bootstrap seed of NaN',() => pair(0, 'W', 'W'), 'a', NaN, /bootstrapSeed.*NaN/],
    ['a bootstrap seed of 1.5', () => pair(0, 'W', 'W'), 'a', 1.5, /bootstrapSeed.*1\.5/],
  ])('throws for %s', (_name, make, who, bootstrapSeed, message) => {
    const run = (): unknown => pairStatistics(make(), { agent: who, bootstrapSeed });
    expect(run).toThrow(TypeError);
    expect(run).toThrow(message);
  });

  it('takes the interval from sorted resamples at indexes 249 and 9749', () => {
    const scores = [1, 0.75, 0.5, 0.5, 0.25, 0, 1, 0.75, 0.5, 0.25, 0.5, 1];
    const letters = {
      1: ['W', 'W'],
      0.75: ['W', 'T'],
      0.5: ['T', 'T'],
      0.25: ['L', 'T'],
      0: ['L', 'L'],
    } as const;
    const records = scores.flatMap((score, i) => {
      const [first, second] = letters[score as keyof typeof letters];
      return pair(i, first, second);
    });
    const sortedMeans = (bootstrapSeed: number): number[] => {
      const random = mulberry32(bootstrapSeed);
      return Array.from({ length: 10000 }, () => {
        let sum = 0;
        for (let k = 0; k < scores.length; k += 1) {
          sum += scores[Math.floor(random() * scores.length)]!;
        }
        return sum / scores.length;
      }).sort((x, y) => x - y);
    };
    // seed chosen because both neighbours differ (indexes 250 / 9750 would change low and high)
    const seed = 693;
    const means = sortedMeans(seed);
    const s = pairStatistics(records, { agent: 'a', bootstrapSeed: seed });
    expect(s.interval!.low).toBe(means[249]);
    expect(s.interval!.high).toBe(means[9749]);
    expect(means[250]).not.toBe(means[249]);
    expect(means[9750]).not.toBe(means[9749]);
  });
});
