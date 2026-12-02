// The full tier, `npm run test:slow`: the same tests as `npm test`, at the round-2 sample sizes.
// Tests read the tier through `tierSize` in @battlelens/testkit. Only sizes differ, never assertions.
import { defineConfig, mergeConfig } from 'vitest/config';
import smoke from './vitest.config.js';

export default mergeConfig(smoke, defineConfig({ test: { env: { BATTLELENS_TIER: 'full' } } }));
