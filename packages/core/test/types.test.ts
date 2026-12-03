import { describe, expect, it } from 'vitest';
import { SIDE_IDS, VIEWS, actionToChoice, opponentOf, toFormatId, toSeed } from '../src/index.js';
import type { Action, FormatId, Seed, View } from '../src/index.js';

describe('view', () => {
  it('lists the two views, ground truth first', () => {
    const views: readonly View[] = VIEWS;
    expect(views).toEqual(['omniscient', 'player']);
  });
});

describe('format id', () => {
  it('accepts a simulator format id unchanged', () => {
    const id: FormatId = toFormatId('gen9randombattle');
    expect(id).toBe('gen9randombattle');
  });

  it.each(['[Gen 9] OU', 'Gen9OU', 'gen9-ou', ' gen9ou', ''])('rejects %j instead of normalizing it', (text) => {
    expect(() => toFormatId(text)).toThrow(TypeError);
  });
});

describe('side', () => {
  it('lists both sides in order', () => {
    expect(SIDE_IDS).toEqual(['p1', 'p2']);
  });

  it('names the opponent of each side', () => {
    expect(opponentOf('p1')).toBe('p2');
    expect(opponentOf('p2')).toBe('p1');
  });
});

describe('seed', () => {
  it('accepts four 16-bit integers', () => {
    const seed: Seed = toSeed([0, 1, 65535, 4]);
    expect(seed).toEqual([0, 1, 65535, 4]);
  });

  it('returns a copy, so a later change to the input cannot change the seed', () => {
    const input = [1, 2, 3, 4];
    const seed = toSeed(input);
    input[0] = 9;
    expect(seed).toEqual([1, 2, 3, 4]);
  });

  it.each([
    ['three numbers', [1, 2, 3]],
    ['five numbers', [1, 2, 3, 4, 5]],
    ['a number above 16 bits', [1, 2, 3, 65536]],
    ['a negative number', [1, 2, 3, -1]],
    ['a fraction', [1, 2, 3, 0.5]],
    ['NaN', [1, 2, 3, Number.NaN]],
    ['an array of four empty slots', new Array<number>(4)],
  ])('rejects %s', (_label, values) => {
    expect(() => toSeed(values)).toThrow(TypeError);
  });
});

describe('action', () => {
  it('writes an Ultra Burst', () => {
    expect(actionToChoice({ kind: 'move', slot: 2, modifier: 'ultra' })).toBe('move 2 ultra');
  });

  it.each<[Action, string]>([
    [{ kind: 'move', slot: 1 }, 'move 1'],
    [{ kind: 'move', slot: 2, modifier: 'mega' }, 'move 2 mega'],
    [{ kind: 'move', slot: 3, modifier: 'zmove' }, 'move 3 zmove'],
    [{ kind: 'move', slot: 4, modifier: 'terastallize' }, 'move 4 terastallize'],
    [{ kind: 'switch', slot: 6 }, 'switch 6'],
    [{ kind: 'default' }, 'default'],
  ])('writes %j as the choice "%s"', (action, choice) => {
    expect(actionToChoice(action)).toBe(choice);
  });

  it.each<[string, Action]>([
    ['slot zero', { kind: 'move', slot: 0 }],
    ['a fractional slot', { kind: 'switch', slot: 1.5 }],
    ['a negative slot', { kind: 'switch', slot: -2 }],
  ])('rejects %s, because slots are numbered from 1 as in the protocol', (_label, action) => {
    expect(() => actionToChoice(action)).toThrow(TypeError);
  });
});
