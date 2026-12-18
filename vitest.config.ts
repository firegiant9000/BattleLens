import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Lets the match runner tests register their own agents modules (bench/suites/shared/agents-modules.ts).
    env: { BATTLELENS_TEST_AGENTS: '1' },
    // bench/test holds tests of the benchmark suites' code at sizes of a few iterations. The benchmarks
    // themselves (bench/suites/*/run.ts) are never started by a test at measuring sizes.
    include: ['packages/*/test/**/*.test.ts', 'scripts/test/**/*.test.ts', 'bench/test/**/*.test.ts'],
  },
});
