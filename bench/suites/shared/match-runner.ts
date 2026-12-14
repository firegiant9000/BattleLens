// Plays one match with 1 to 16 workers (spec 6.3). The pairs are handed out in contiguous blocks, each block
// to one worker with the number of its first pair; the records are put back in order of pair and game and
// pairStatistics is computed once over all of them. A worker that dies, or a playMatch error in a worker,
// makes the call reject and no records are returned.
import { Worker } from 'node:worker_threads';
import { pairStatistics } from '@battlelens/arena';
import type { GameRecord, MatchPair, PairStatistics, Provenance } from '@battlelens/arena';
import type { FormatId } from '@battlelens/core';
import type { MatchJob, MatchWorkerReply } from './match-worker.js';

export const MAX_WORKERS = 16;

export interface PlayMatchWithWorkersOptions {
  readonly format: FormatId;
  /** Absolute path of a module that exports `createAgent(id, { settings, setTable }): Agent`. */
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
  const blocks = blocksOf(options.pairs.length, workers);
  const started: Worker[] = [];
  try {
    const parts = await Promise.all(
      blocks.map(
        ([first, length], w) =>
          new Promise<GameRecord[]>((resolve, reject) => {
            const job: MatchJob = {
              format: options.format,
              agentsModule: options.agentsModule,
              agentIds: options.agentIds,
              settings: options.settings,
              setTable: options.setTable,
              salt: options.salt,
              provenance: options.provenance,
              pairs: options.pairs.slice(first, first + length),
              firstPair: first,
            };
            const worker = new Worker(new URL('./match-worker.ts', import.meta.url), {
              workerData: job,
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
