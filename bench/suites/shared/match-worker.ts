// One worker of a match (spec 6.3). It is told the format, the two agents by id, the settings and set table,
// the salt, the provenance and its pairs with the number of the first one. It makes the agents itself, calls
// playMatch, and posts { ok: true, records } or { ok: false, name, message } once.
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import type { Agent, MatchPair, Provenance, playMatch } from '@battlelens/arena';
import type { FormatId } from '@battlelens/core';

export interface MatchJob {
  readonly format: FormatId;
  /** Absolute path of a module that exports `createAgent(id, { settings, setTable }): Agent`. */
  readonly agentsModule: string;
  readonly agentIds: readonly [string, string];
  readonly settings: Record<string, unknown>;
  readonly setTable: unknown;
  readonly salt: string;
  readonly provenance: Provenance;
  readonly pairs: readonly MatchPair[];
  readonly firstPair: number;
}

export type MatchWorkerReply =
  | { readonly ok: true; readonly records: ReturnType<typeof playMatch> }
  | { readonly ok: false; readonly name: string; readonly message: string };

async function run(job: MatchJob): Promise<MatchWorkerReply> {
  try {
    // A worker thread does not get the TypeScript loader of the process that started it; register it here,
    // before anything of the repo is imported (this file imports only types and node: modules statically).
    const { register } = await import('tsx/esm/api');
    register();
    const { playMatch } = await import('@battlelens/arena');
    const module = (await import(pathToFileURL(job.agentsModule).href)) as {
      createAgent: (id: string, context: { settings: Record<string, unknown>; setTable: unknown }) => Agent;
    };
    const context = { settings: job.settings, setTable: job.setTable };
    const records = playMatch({
      format: job.format,
      agents: [module.createAgent(job.agentIds[0], context), module.createAgent(job.agentIds[1], context)],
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

if (parentPort !== null) {
  const port = parentPort;
  void run(workerData as MatchJob).then((reply) => port.postMessage(reply));
}
