// The test twin of bench/suites/shared/match-worker-bootstrap.mjs: registers tsx, then loads the test worker entry.
import { register } from 'tsx/esm/api';

register();
await import('./match-worker-entry-test.ts');
