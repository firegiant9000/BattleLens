import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/index.js';

describe('mulberry32', () => {
  it('gives the round-2 sequence for a seed', () => {
    const next = mulberry32(1);
    expect([next(), next(), next()]).toEqual([0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
    const other = mulberry32(31007);
    expect([other(), other(), other()]).toEqual([0.2341093234717846, 0.6143942750059068, 0.5512150600552559]);
  });
});
