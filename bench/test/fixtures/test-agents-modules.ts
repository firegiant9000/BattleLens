// The test-only table of agents modules (see registerTestAgentsModules in bench/suites/shared/agents-modules.ts).
// The import is static, so scripts/check-boundaries.mjs sees it; only bench/test files import this one.
import type { AgentsModule } from '../../suites/shared/agents-modules.js';

export const TEST_AGENTS_MODULES: Record<string, () => Promise<AgentsModule>> = {
  // The agents of bench/test/match-runner.test.ts ('steady' and 'faulty'), which have no other use.
  'match-runner-test': () => import('./match-runner-agents.js'),
};
