import { expect, it } from 'vitest';

it('the payoff index exports exactly these names', async () => {
  expect(Object.keys(await import('@battlelens/payoff')).sort()).toEqual([
    'LOOK_AHEAD_DEFAULTS',
    'RULES',
    'SCORES',
    'decideRow',
    'payoffTable',
    'sampleSeed',
    'scoreTable',
  ]);
});
