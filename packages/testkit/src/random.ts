import { toSeed } from '@battlelens/core';
import type { FormatId, Seed } from '@battlelens/core';
import { generateTeam } from '@battlelens/sim-adapter';

function requireUint32(n: number, what: string): void {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) {
    throw new RangeError(`${what} must be an integer from 0 to 4294967295, got ${n}`);
  }
}

/** Spreads one number over the simulator's four-number seed. Same arithmetic as round 2's `seed4`. */
export function seed4(n: number): Seed {
  requireUint32(n, 'a seed number');
  return toSeed([n & 0xffff, (n >>> 16) & 0xffff, (n * 7919) & 0xffff, (n * 104729) & 0xffff]);
}

/**
 * A small seeded generator of numbers in [0, 1), for randomness that belongs to a test and must not
 * touch the simulator's own generator. Same arithmetic as round 2's `mulberry32`.
 */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The `n`th seeded team from a format's own generator, packed. Same seeds as round 2's `randTeam`. */
export function randomTeam(format: FormatId, n: number): string {
  requireUint32(n, 'a team number');
  return generateTeam(format, seed4((n * 2654435761) >>> 0));
}
