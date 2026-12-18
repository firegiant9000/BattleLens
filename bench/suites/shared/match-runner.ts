// Plays one match with 1 to 16 workers (spec 6.3). The pairs are handed out in contiguous blocks, each block
// to one worker with the number of its first pair; the records are put back in order of pair and game and
// pairStatistics is computed once over all of them. A worker that dies, or a playMatch error in a worker,
// makes the call reject and no records are returned.
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { pairStatistics } from '@battlelens/arena';
import type { GameRecord, MatchPair, PairStatistics, Provenance } from '@battlelens/arena';
import type { FormatId } from '@battlelens/core';
import { AGENTS_MODULE_IDS, isAgentsModuleId } from './agents-modules.js';
import type { MatchJob, MatchWorkerReply } from './match-worker.js';
// Type-only: the runner never loads match-worker.ts itself; the worker entry does. (agents-modules.ts loads an
// agents module only when its function is called, which the runner never does.)

export const MAX_WORKERS = 16;

// Every worker starts the same fixed file, match-worker-bootstrap.mjs, which loads match-worker-entry.ts; that entry
// loads the agents module the caller named by id through the static table in agents-modules.ts. No import on this
// path has a computed specifier, so scripts/check-boundaries.mjs sees all of them.
// Agents must keep nothing across games or pairs (spec 6.3, Stage 2 test 14); see agents-modules.ts.
const BOOTSTRAP = fileURLToPath(new URL('./match-worker-bootstrap.mjs', import.meta.url));

export interface PlayMatchWithWorkersOptions {
  readonly format: FormatId;
  /** The id of an agents module in agents-modules.ts (not a path). An unknown id is refused before any worker starts. */
  readonly agentsModule: string;
  readonly agentIds: readonly [string, string];
  readonly settings: Record<string, unknown>;
  readonly setTable: unknown;
  readonly salt: string;
  readonly provenance: Provenance;
  readonly pairs: readonly MatchPair[];
  /** From 1 to 16. */
  readonly workers: number;
  /** The id of the agent `pairStatistics` scores. */
  readonly scored: string;
  readonly bootstrapSeed: number;
  /** Tests only: a worker bootstrap file that registers test agents modules; ignored unless BATTLELENS_TEST_AGENTS=1. */
  readonly testBootstrap?: string;
}

export interface MatchResult {
  readonly records: GameRecord[];
  readonly statistics: PairStatistics;
}

/** Splits `count` pairs into at most `workers` contiguous blocks of near-equal size: [first, length]. */
export function blocksOf(count: number, workers: number): [number, number][] {
  const n = Math.min(workers, count);
  const blocks: [number, number][] = [];
  let first = 0;
  for (let w = 0; w < n; w++) {
    const length = Math.floor(count / n) + (w < count % n ? 1 : 0);
    blocks.push([first, length]);
    first += length;
  }
  return blocks;
}

export async function playMatchWithWorkers(options: PlayMatchWithWorkersOptions): Promise<MatchResult> {
  const { workers } = options;
  if (!Number.isInteger(workers) || workers < 1 || workers > MAX_WORKERS) {
    throw new RangeError(`playMatchWithWorkers: workers must be an integer from 1 to ${MAX_WORKERS}, got ${String(workers)}`);
  }
  if (!isAgentsModuleId(options.agentsModule)) {
    throw new TypeError(`playMatchWithWorkers: unknown agents module ${JSON.stringify(options.agentsModule)}; the known ids are ${AGENTS_MODULE_IDS.join(', ')}`);
  }
  const blocks = blocksOf(options.pairs.length, workers);
  const started: Worker[] = [];
  try {
    const parts = await Promise.all(
      blocks.map(
        ([first, length], w) =>
          new Promise<GameRecord[]>((resolve, reject) => {
            const job: MatchJob = {
              format: options.format,
              agentIds: options.agentIds,
              settings: options.settings,
              setTable: options.setTable,
              salt: options.salt,
              provenance: options.provenance,
              pairs: options.pairs.slice(first, first + length),
              firstPair: first,
            };
            // A test bootstrap is honoured only with BATTLELENS_TEST_AGENTS=1; production never sets it.
            const bootstrap = process.env.BATTLELENS_TEST_AGENTS === '1' && options.testBootstrap ? options.testBootstrap : BOOTSTRAP;
            const worker = new Worker(bootstrap, { workerData: { ...job, agentsModule: options.agentsModule } });
            started.push(worker);
            let replied = false;
            worker.once('message', (reply: MatchWorkerReply) => {
              replied = true;
              if (reply.ok) resolve(reply.records);
              else reject(new Error(`worker ${w}: ${reply.name}: ${reply.message}`));
            });
            worker.once('error', (error) => reject(new Error(`worker ${w} failed: ${error.message}`, { cause: error })));
            worker.once('exit', (code) => {
              if (!replied) reject(new Error(`worker ${w} exited with code ${code} before it replied`));
            });
          }),
      ),
    );
    const records = parts.flat().sort((x, y) => x.pair!.index - y.pair!.index || x.pair!.game - y.pair!.game);
    const statistics = pairStatistics(records, { agent: options.scored, bootstrapSeed: options.bootstrapSeed });
    return { records, statistics };
  } finally {
    await Promise.allSettled(started.map((worker) => worker.terminate()));
  }
}
