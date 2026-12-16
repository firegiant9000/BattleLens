// The test twin of bench/suites/shared/match-worker-entry.ts: it registers the test table in the worker thread, then
// loads the real entry. The runner starts it (through match-worker-bootstrap-test.mjs) only when a test asks and
// BATTLELENS_TEST_AGENTS=1; production code never imports bench/test.
import { registerTestAgentsModules } from '../../suites/shared/agents-modules.js';
import { TEST_AGENTS_MODULES } from './test-agents-modules.js';

registerTestAgentsModules(TEST_AGENTS_MODULES);
await import('../../suites/shared/match-worker-entry.js');
