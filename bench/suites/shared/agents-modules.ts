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

type AgentsModuleTable = Record<string, () => Promise<AgentsModule>>;

const AGENTS_MODULES: AgentsModuleTable = {};

// Tests add their own static table with registerTestAgentsModules, and only with BATTLELENS_TEST_AGENTS=1 (vitest
// sets it). Nothing here imports bench/test: the test's own worker entry registers its table in the worker thread.
const TESTING = (): boolean => process.env.BATTLELENS_TEST_AGENTS === '1';
const TEST_AGENTS_MODULES: AgentsModuleTable = {};

export function registerTestAgentsModules(table: AgentsModuleTable): void {
  if (!TESTING()) throw new Error('registerTestAgentsModules: BATTLELENS_TEST_AGENTS=1 is not set');
  Object.assign(TEST_AGENTS_MODULES, table);
}

/** The production ids only; test ids are never listed in an error. */
export const AGENTS_MODULE_IDS: readonly string[] = Object.keys(AGENTS_MODULES);

export function isAgentsModuleId(id: unknown): id is string {
  return typeof id === 'string' && (Object.hasOwn(AGENTS_MODULES, id) || (TESTING() && Object.hasOwn(TEST_AGENTS_MODULES, id)));
}

/** Loads the agents module with this id; an id that is not in the table is refused with a TypeError. */
export async function loadAgentsModule(id: string): Promise<AgentsModule> {
  if (!isAgentsModuleId(id)) {
    throw new TypeError(`unknown agents module ${JSON.stringify(id)}; the known ids are ${AGENTS_MODULE_IDS.join(', ')}`);
  }
  return (Object.hasOwn(AGENTS_MODULES, id) ? AGENTS_MODULES : TEST_AGENTS_MODULES)[id]!();
}
