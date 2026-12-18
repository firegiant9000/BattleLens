import { describe, expect, it } from 'vitest';
import { random } from '@battlelens/agents';
import { playMatch } from '../src/index.js';
import type { Agent } from '../src/index.js';
import { FOUR_FORMATS, PROVENANCE, gameOptions } from './helpers.js';

const FORMAT = FOUR_FORMATS[0]!;
const SALT = '0123456789abcdef0123456789abcdef';

const other: Agent = { ...random, info: { ...random.info, id: 'random-other' } };

function pairsOf(count: number) {
  return Array.from({ length: count }, (_, k) => {
    const { seed, teams } = gameOptions(FORMAT, k, { p1: random, p2: random });
    return { seed, teams };
  });
}

describe('the first pair number', () => {
  it('is recorded as the index of the first pair and changes nothing else', () => {
    const pairs = pairsOf(2);
    const base = { format: FORMAT, agents: [random, other] as const, pairs, provenance: PROVENANCE, salt: SALT };
    const plain = playMatch(base);
    const shifted = playMatch({ ...base, firstPair: 5 });
    expect(shifted.map((r) => r.pair)).toEqual([
      { index: 5, game: 0 },
      { index: 5, game: 1 },
      { index: 6, game: 0 },
      { index: 6, game: 1 },
    ]);
    expect(plain.map((r) => r.pair)).toEqual([
      { index: 0, game: 0 },
      { index: 0, game: 1 },
      { index: 1, game: 0 },
      { index: 1, game: 1 },
    ]);
    expect(shifted.map((r) => ({ ...r, pair: null }))).toEqual(plain.map((r) => ({ ...r, pair: null })));
  });

  it('is 0 when left out', () => {
    const base = { format: FORMAT, agents: [random, other] as const, pairs: pairsOf(1), provenance: PROVENANCE, salt: SALT };
    expect(playMatch({ ...base, firstPair: 0 })).toEqual(playMatch(base));
  });

  it('must be a non-negative whole number', () => {
    const base = { format: FORMAT, agents: [random, other] as const, pairs: pairsOf(1), provenance: PROVENANCE, salt: SALT };
    expect(() => playMatch({ ...base, firstPair: -1 })).toThrow();
    expect(() => playMatch({ ...base, firstPair: 1.5 })).toThrow();
  });
});
