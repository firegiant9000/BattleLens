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
