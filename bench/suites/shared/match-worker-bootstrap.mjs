// The file a match worker thread starts (match-runner.ts). A worker thread does not get the TypeScript loader
// of the process that started it, so this plain file registers tsx and then loads the fixed worker entry.
// Both imports are string literals, so scripts/check-boundaries.mjs sees them.
import { register } from 'tsx/esm/api';

register();
await import('./match-worker-entry.ts');
