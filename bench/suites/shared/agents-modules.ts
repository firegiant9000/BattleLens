// The agents modules a match worker can load, by id. Every import below is a string literal, so
// scripts/check-boundaries.mjs reads each one; nothing in the worker path imports a computed specifier. To make a
// suite's agents available to the match runner, add a line here: the id is what a caller passes, never a path.
//
// An agents module exports `createAgent: CreateAgent` (match-worker.ts). Its agents must keep nothing across games
// or pairs (spec 6.3, Stage 2 test 14): a worker makes its two agents once and plays all of its block with them,
// so a stateful agent would give different records for different splits.
import type { CreateAgent } from './match-worker.js';

export interface AgentsModule {
  readonly createAgent: CreateAgent;
}

const AGENTS_MODULES = {
  // The agents of bench/test/match-runner.test.ts ('steady' and 'faulty'), which have no other use.
  'match-runner-test': () => import('../../test/fixtures/match-runner-agents.js'),
} satisfies Record<string, () => Promise<AgentsModule>>;

export const AGENTS_MODULE_IDS: readonly string[] = Object.keys(AGENTS_MODULES);

export function isAgentsModuleId(id: unknown): id is keyof typeof AGENTS_MODULES {
  return typeof id === 'string' && Object.hasOwn(AGENTS_MODULES, id);
}

/** Loads the agents module with this id; an id that is not in the table is refused with a TypeError. */
export async function loadAgentsModule(id: string): Promise<AgentsModule> {
  if (!isAgentsModuleId(id)) {
    throw new TypeError(`unknown agents module ${JSON.stringify(id)}; the known ids are ${AGENTS_MODULE_IDS.join(', ')}`);
  }
  return AGENTS_MODULES[id]();
}
