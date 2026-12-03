/** `smoke` is `npm test`; `full` is `npm run test:slow`, which sets BATTLELENS_TIER=full. */
export type Tier = 'smoke' | 'full';

export function currentTier(): Tier {
  const value = process.env['BATTLELENS_TIER'];
  if (value === undefined || value === 'smoke') return 'smoke';
  if (value === 'full') return 'full';
  throw new Error(`BATTLELENS_TIER must be "smoke" or "full", got ${JSON.stringify(value)}`);
}

/** Picks a sample size for the tier that is running. Only sizes differ between tiers, never assertions. */
export function tierSize(sizes: Readonly<Record<Tier, number>>): number {
  return sizes[currentTier()];
}
