import { describe, expect, it } from 'vitest';
import { calculate, Generations, Move, Pokemon } from '@smogon/calc';

describe('pinned calculator (smoke)', () => {
  it('returns sixteen damage rolls for a plain Gen 9 hit', () => {
    const gen = Generations.get(9);
    const result = calculate(
      gen,
      new Pokemon(gen, 'Garchomp', { level: 100 }),
      new Pokemon(gen, 'Heatran', { level: 100 }),
      new Move(gen, 'Earthquake'),
    );
    const rolls = result.damage as number[];
    expect(Array.isArray(rolls)).toBe(true);
    expect(rolls).toHaveLength(16);
    expect(Math.min(...rolls)).toBeGreaterThan(0);
  });
});
