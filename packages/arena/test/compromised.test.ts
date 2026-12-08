import { describe, expect, it } from 'vitest';
import { AdapterError } from '@battlelens/core';
import type { LegalAction, PlayerAgent, PlayerObservation, SideId } from '@battlelens/core';
import { random } from '@battlelens/agents';
import { playGame } from '../src/index.js';
import { FOUR_FORMATS, gameOptions } from './helpers.js';

const cyclic: Record<string, unknown> = { kind: 'move', slot: 1 };
cyclic.self = cyclic;

const CASES: readonly (readonly [string, () => unknown, string, string | null])[] = [
  ['an unlisted slot', () => ({ kind: 'move', slot: 9 }), 'agent-unlisted-action', '{"kind":"move","slot":9}'],
  [
    'an unlisted modifier',
    () => ({ kind: 'switch', slot: 1, modifier: 'mega' }),
    'agent-unlisted-action',
    '{"kind":"switch","slot":1,"modifier":"mega"}',
  ],
  ['a string', () => 'move 1', 'agent-unlisted-action', '"move 1"'],
  ['undefined', () => undefined, 'agent-unlisted-action', null],
  ['NaN', () => NaN, 'agent-unlisted-action', 'null'],
  ['a function', () => () => 1, 'agent-unlisted-action', null],
  ['a self-referring object', () => cyclic, 'agent-unlisted-action', null],
  [
    'a thrown Error',
    () => {
      throw new Error('boom');
    },
    'agent-error',
    null,
  ],
  [
    'a thrown AdapterError',
    () => {
      throw new AdapterError('calculator-exception', 'no');
    },
    'calculator-error',
    'calculator-exception',
  ],
  [
    'a thrown AdapterError for a species the set table does not list',
    () => {
      throw new AdapterError('unlisted-species', 'no sets');
    },
    'calculator-error',
    'unlisted-species',
  ],
  [
    'a thrown AdapterError for a position that could not be described or rebuilt',
    () => {
      throw new AdapterError('position-exception', 'no position');
    },
    'calculator-error',
    'position-exception',
  ],
];

/** Behaves as random; at its `nth` decision answers with `third(observation)`. Counts the calls of each side. */
function faulty(
  side: SideId,
  nth: number,
  third: (obs: PlayerObservation) => unknown,
  calls: Record<SideId, number>,
): Record<SideId, PlayerAgent> {
  const wrap = (who: SideId): PlayerAgent => ({
    kind: 'player',
    info: random.info,
    start(game) {
      const decide = random.start(game);
      return (obs) => {
        calls[who] += 1;
        if (who === side && calls[who] === nth) return third(obs) as never;
        return decide(obs);
      };
    },
  });
  return { p1: wrap('p1'), p2: wrap('p2') };
}

const RANDOM = FOUR_FORMATS[0]!;

describe('strict answers on a real game', () => {
  const withKind = (obs: PlayerObservation, kind: string): LegalAction => {
    const found = obs.legalActions.find((a) => a.kind === kind);
    if (found === undefined) throw new Error(`no listed ${kind}`);
    return found;
  };
  const strictCases: readonly (readonly [string, (obs: PlayerObservation) => object])[] = [
    [
      'a listed switch carrying a modifier',
      (obs) => ({ ...withKind(obs, 'switch'), possiblyIllegal: undefined, modifier: 'mega' }),
    ],
    ['a listed move with an extra field', (obs) => ({ ...withKind(obs, 'move'), note: 'x' })],
  ];
  it.each(strictCases)('%s is unlisted', (_name, build) => {
    const calls = { p1: 0, p2: 0 };
    let answered = '';
    const agents = faulty('p1', 3, (obs) => {
      const answer = build(obs);
      answered = JSON.stringify(answer);
      return answer;
    }, calls);
    const record = playGame(gameOptions(RANDOM, 0, agents));
    expect(record.compromised).toMatchObject({ reason: 'agent-unlisted-action', side: 'p1', detail: answered });
    expect(record.events).toHaveLength(2 + calls.p2);
  });
});

describe('other faults', () => {
  it('an agent that throws a value with no string form is an agent-error', () => {
    const calls = { p1: 0, p2: 0 };
    const agents = faulty('p1', 3, () => {
      throw Object.create(null);
    }, calls);
    const record = playGame(gameOptions(RANDOM, 0, agents));
    expect(record.compromised).toMatchObject({ reason: 'agent-error', side: 'p1', detail: null });
  });

  it('an AdapterError whose message getter throws is a calculator-error with the fallback message', () => {
    const calls = { p1: 0, p2: 0 };
    const agents = faulty('p1', 3, () => {
      const error = new AdapterError('calculator-exception', 'x');
      Object.defineProperty(error, 'message', {
        get() {
          throw 0;
        },
      });
      throw error;
    }, calls);
    const record = playGame(gameOptions(RANDOM, 0, agents));
    expect(record.compromised).toEqual({
      reason: 'calculator-error',
      side: 'p1',
      message: 'a thrown value that has no message or string form',
      detail: 'calculator-exception',
    });
  });

  it.each([
    ['an object', { evil: true }],
    ['an unlisted string', 'made-up'],
    ['a number', 7],
  ])('an AdapterError whose reason is %s has detail null', (_name, reason) => {
    const calls = { p1: 0, p2: 0 };
    const agents = faulty('p1', 3, () => {
      const error = new AdapterError('calculator-exception', 'no');
      Object.defineProperty(error, 'reason', { value: reason });
      throw error;
    }, calls);
    const record = playGame(gameOptions(RANDOM, 0, agents));
    expect(record.compromised).toEqual({ reason: 'calculator-error', side: 'p1', message: 'no', detail: null });
  });

  it('the record\'s compromised field is a copy that serialises unchanged', () => {
    const calls = { p1: 0, p2: 0 };
    const record = playGame(gameOptions(RANDOM, 0, faulty('p1', 3, () => 'move 1', calls)));
    const before = JSON.stringify(record);
    expect(JSON.parse(before)).toEqual(record);
    expect(record.compromised).not.toBeNull();
  });

  it('a p2 fault keeps p1\'s earlier events and submits nothing at the fault\'s decision point', () => {
    const calls = { p1: 0, p2: 0 };
    const record = playGame(gameOptions(RANDOM, 0, faulty('p2', 3, () => 'move 1', calls)));
    expect(record.compromised).toMatchObject({ reason: 'agent-unlisted-action', side: 'p2', detail: '"move 1"' });
    expect(calls.p2).toBe(3);
    // Two earlier decision points, both sides submitted; p1 was asked a third time but not submitted.
    expect(calls.p1).toBe(3);
    expect(record.events).toHaveLength(4);
    expect(record.events.filter((e) => e.side === 'p1')).toHaveLength(2);
  });
});

describe('configuration errors before the battle is created', () => {
  /** A random agent that counts its `start` calls and uses `info` as given. */
  function probe(info: PlayerAgent['info'] | (() => PlayerAgent['info']), starts: { count: number }): PlayerAgent {
    const agent: PlayerAgent = {
      kind: 'player',
      info: random.info,
      start(game) {
        starts.count += 1;
        return random.start(game);
      },
    };
    if (typeof info === 'function') Object.defineProperty(agent, 'info', { get: info });
    else Object.defineProperty(agent, 'info', { value: info });
    return agent;
  }

  it('a throwing info getter throws from playGame and start is never called', () => {
    const starts = { count: 0 };
    const bad = probe(() => {
      throw new Error('no info');
    }, starts);
    expect(() => playGame(gameOptions(RANDOM, 0, { p1: bad, p2: random }))).toThrow(/p1 agent's info/);
    expect(starts.count).toBe(0);
  });

  it.each([
    ['a BigInt', { big: 1n }],
    ['NaN', { n: NaN }],
    ['an undefined value', { u: undefined }],
  ])('settings holding %s throw before start', (_name, settings) => {
    const starts = { count: 0 };
    const bad = probe({ ...random.info, settings: settings as never }, starts);
    expect(() => playGame(gameOptions(RANDOM, 0, { p1: random, p2: bad }))).toThrow(/p2 agent's info/);
    expect(starts.count).toBe(0);
  });

  it.each([NaN, -1, 2 ** 32, 1.5])('an agent seed of %s throws before start', (agentSeed) => {
    const starts = { count: 0 };
    const options = gameOptions(RANDOM, 0, { p1: probe(random.info, starts), p2: random });
    expect(() => playGame({ ...options, agentSeeds: { p1: agentSeed, p2: 1 } })).toThrow(/p1 agent seed/);
    expect(starts.count).toBe(0);
  });

  it('an agent seed of -0 is recorded as 0', { timeout: 20_000 }, () => {
    const options = gameOptions(RANDOM, 0, { p1: random, p2: random });
    const record = playGame({ ...options, agentSeeds: { p1: -0, p2: 1 } });
    expect(Object.is(record.agents.p1.seed, 0)).toBe(true);
  });

  it('an agent that changes its settings during the game is recorded with the starting settings', () => {
    const settings: Record<string, unknown> = { level: 1 };
    const agent: PlayerAgent = {
      kind: 'player',
      info: { ...random.info, settings: settings as never },
      start(game) {
        const decide = random.start(game);
        return (obs) => {
          settings.level = 2;
          return decide(obs);
        };
      },
    };
    const record = playGame(gameOptions(RANDOM, 0, { p1: agent, p2: random }));
    expect(record.agents.p1.settings).toEqual({ level: 1 });
  });
});

describe('games compromised by an agent', () => {
  for (const format of FOUR_FORMATS) {
    it.each(CASES)(`${format}: third answer is %s`, (_name, third, reason, detail) => {
      const calls = { p1: 0, p2: 0 };
      const counting = (side: SideId, inner: PlayerAgent): PlayerAgent => ({
        kind: 'player',
        info: inner.info,
        start(game) {
          const decide = inner.start(game);
          return (obs) => {
            calls[side] += 1;
            if (side === 'p1' && calls.p1 === 3) return third() as never;
            return decide(obs);
          };
        },
      });
      const options = gameOptions(format, 0, { p1: counting('p1', random), p2: counting('p2', random) });
      const record = playGame(options);
      expect(record.compromised).toMatchObject({ reason, side: 'p1', detail });
      expect(record.compromised?.message).toEqual(expect.any(String));
      expect(record.result).toEqual({ ended: false, winner: null, turns: expect.any(Number) });
      expect(record.logHash).toMatch(/^[0-9a-f]{64}$/);
      // p1's third answer was the last call it got; p2 had been asked once per earlier decision point.
      expect(calls.p1).toBe(3);
      expect(record.events).toHaveLength(2 + calls.p2);
    });
  }
});
