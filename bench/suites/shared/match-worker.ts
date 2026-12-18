// The worker side of a match (spec 6.3). A worker is told the format, the two agents by id, the settings and
// set table, the salt, the provenance and its pairs with the number of the first one. It makes the agents
// itself, calls playMatch, and posts { ok: true, records } or { ok: false, name, message } once.
//
// The worker entry is fixed (match-worker-entry.ts). A suite makes its agents available by adding an agents
// module, which exports `createAgent`, to the static table in agents-modules.ts; the caller of the runner names
// it by id. The entry calls `serveMatchJob` from here with that module's `createAgent`.
import { parentPort, workerData } from 'node:worker_threads';
import { playMatch } from '@battlelens/arena';
import type { Agent, GameRecord, MatchPair, Provenance } from '@battlelens/arena';
import type { FormatId } from '@battlelens/core';

export interface AgentContext {
  readonly settings: Record<string, unknown>;
  readonly setTable: unknown;
}

/**
 * Agents made by this must keep nothing across games or pairs (spec 6.3, Stage 2 test 14): a worker makes its
 * two agents once and plays its whole block with them, so state would make records depend on the split.
 */
export type CreateAgent = (id: string, context: AgentContext) => Agent;

export interface MatchJob {
  readonly format: FormatId;
  readonly agentIds: readonly [string, string];
  readonly settings: Record<string, unknown>;
  readonly setTable: unknown;
  readonly salt: string;
  readonly provenance: Provenance;
  readonly pairs: readonly MatchPair[];
  readonly firstPair: number;
}

export type MatchWorkerReply =
  | { readonly ok: true; readonly records: GameRecord[] }
  | { readonly ok: false; readonly name: string; readonly message: string };

/** Plays the job; a throw of any kind becomes a failed reply, never a thrown error. */
export function runMatchJob(job: MatchJob, createAgent: CreateAgent): MatchWorkerReply {
  try {
    const context = { settings: job.settings, setTable: job.setTable };
    const records = playMatch({
      format: job.format,
      agents: [createAgent(job.agentIds[0], context), createAgent(job.agentIds[1], context)],
      pairs: job.pairs,
      provenance: job.provenance,
      salt: job.salt,
      firstPair: job.firstPair,
    });
    return { ok: true, records };
  } catch (error) {
    const e = error instanceof Error ? error : new Error(String(error));
    return { ok: false, name: e.name, message: e.message };
  }
}

/** Called by a worker entry: plays the job the runner gave this thread and posts the reply. */
export function serveMatchJob(createAgent: CreateAgent): void {
  if (parentPort === null) throw new Error('serveMatchJob: this module is not running in a worker thread');
  parentPort.postMessage(runMatchJob(workerData as MatchJob, createAgent));
}
