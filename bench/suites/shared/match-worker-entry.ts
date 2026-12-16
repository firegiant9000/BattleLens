// The fixed entry of every match worker thread (spec 6.3). match-worker-bootstrap.mjs loads it after it has
// registered the TypeScript loader. It takes the agents-module id the runner put in workerData, loads that
// module through the static table in agents-modules.ts and plays the job with the module's `createAgent`.
import { workerData } from 'node:worker_threads';
import { loadAgentsModule } from './agents-modules.js';
import { serveMatchJob } from './match-worker.js';
import type { MatchJob } from './match-worker.js';

const { agentsModule } = workerData as MatchJob & { readonly agentsModule: string };
const { createAgent } = await loadAgentsModule(agentsModule);
serveMatchJob(createAgent);
