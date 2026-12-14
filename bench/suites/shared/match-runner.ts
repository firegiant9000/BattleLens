// Plays one match with 1 to 16 workers (spec 6.3). The pairs are handed out in contiguous blocks, each block
// to one worker with the number of its first pair; the records are put back in order of pair and game and
// pairStatistics is computed once over all of them. A worker that dies, or a playMatch error in a worker,
// makes the call reject and no records are returned.
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { pairStatistics } from '@battlelens/arena';
import type { GameRecord, MatchPair, PairStatistics, Provenance } from '@battlelens/arena';
import type { FormatId } from '@battlelens/core';
import type { MatchJob, MatchWorkerReply } from './match-worker.js';
// Type-only: the runner never loads match-worker.ts itself; the worker entry does.

export const MAX_WORKERS = 16;

// WARNING: the `import(workerData.entry)` below is a COMPUTED import, inside a string. scripts/check-boundaries.mjs
// cannot scan it, so the import table does not cover what the entry imports through this line. The entry must be
// a repo file (it is then scanned on its own, as any file is); playMatchWithWorkers checks that it is an absolute
// path to an existing .ts, .js, .mts or .mjs file. A design without a computed import: the worker file itself is
// the fixed entry and takes an agents-module id from a static map of imports.
//
// Agents must keep nothing across games or pairs (spec 6.3: "an agent keeps nothing across games", Stage 2 test
// 14). A worker makes its two agents once and plays all of its block with them, so a stateful agent would give
// different records for different splits.
const BOOTSTRAP = `
const { workerData } = require('node:worker_threads');
(async () => {
  const { register } = await import('tsx/esm/api');
  register();
  await import(workerData.entry);
})().catch((error) => {
  setImmediate(() => { throw error; });
});
`;

export interface PlayMatchWithWorkersOptions {
  readonly format: FormatId;
  /** Absolute path of the worker entry: a module that calls `serveMatchJob(createAgent)` from match-worker.ts. */
  readonly workerEntry: string;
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
  if (!isAbsolute(options.workerEntry) || !/\.(m?[jt]s)$/.test(options.workerEntry) || !existsSync(options.workerEntry)) {
    throw new TypeError(`playMatchWithWorkers: workerEntry must be an absolute path to an existing .ts or .js file, got ${options.workerEntry}`);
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
            // A worker thread does not get the TypeScript loader of the process that started it, so the thread
            // registers tsx first and then loads the entry.
            const worker = new Worker(BOOTSTRAP, {
              eval: true,
              workerData: { ...job, entry: pathToFileURL(options.workerEntry).href },
            });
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
