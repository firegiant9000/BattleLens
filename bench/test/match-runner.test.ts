import { describe, expect, it } from 'vitest';
import { pairStatistics, playMatch } from '@battlelens/arena';
import type { Provenance } from '@battlelens/arena';
import { toFormatId } from '@battlelens/core';
import { createAgent as fixtureCreateAgent } from './fixtures/match-runner-agents.js';
import { fileURLToPath } from 'node:url';
import { AGENTS_MODULE_IDS, registerTestAgentsModules } from '../suites/shared/agents-modules.js';
import { TEST_AGENTS_MODULES } from './fixtures/test-agents-modules.js';
import { playMatchWithWorkers } from '../suites/shared/match-runner.js';
import { pairsFor } from '../suites/shared/seeds.js';

const FORMAT = toFormatId('gen9randombattle');
const SALT = '0123456789abcdef0123456789abcdef';
const PROVENANCE: Provenance = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: { '@battlelens/arena': '0.0.0' },
};
const AGENTS_MODULE = 'match-runner-test';
const PAIRS = 7; // 3 does not divide it
const BOOTSTRAP = 12345;

const createAgent = fixtureCreateAgent;

// The test id lives in bench/test's own table, registered here and, in each worker, by the test bootstrap.
registerTestAgentsModules(TEST_AGENTS_MODULES);
const TEST_BOOTSTRAP = fileURLToPath(new URL('./fixtures/match-worker-bootstrap-test.mjs', import.meta.url));

function options(workers: number, settings: Record<string, unknown> = {}) {
  return {
    format: FORMAT,
    agentsModule: AGENTS_MODULE,
    agentIds: ['faulty', 'steady'] as [string, string],
    settings,
    setTable: null,
    salt: SALT,
    provenance: PROVENANCE,
    pairs: pairsFor(FORMAT, 'tuning', PAIRS).pairs,
    workers,
    scored: 'faulty',
    bootstrapSeed: BOOTSTRAP,
    testBootstrap: TEST_BOOTSTRAP,
  };
}

describe('playMatchWithWorkers', () => {
  it('gives the records and the statistics of one playMatch call with 1, 2 and 3 workers', async () => {
    const o = options(1);
    const reference = playMatch({
      format: FORMAT,
      agents: [createAgent('faulty', { settings: {}, setTable: null }), createAgent('steady', { settings: {}, setTable: null })],
      pairs: o.pairs,
      provenance: PROVENANCE,
      salt: SALT,
    });
    expect(reference).toHaveLength(2 * PAIRS);
    expect(reference.some((record) => record.compromised !== null)).toBe(true);
    const expected = pairStatistics(reference, { agent: 'faulty', bootstrapSeed: BOOTSTRAP });
    for (const workers of [1, 2, 3]) {
      const result = await playMatchWithWorkers(options(workers));
      expect(result.records, `${workers} workers`).toEqual(reference);
      expect(result.statistics, `${workers} workers`).toEqual(expected);
    }
  }, 120_000);

  it('refuses a number of workers outside 1 to 16', async () => {
    await expect(playMatchWithWorkers(options(0))).rejects.toThrow(RangeError);
    await expect(playMatchWithWorkers(options(17))).rejects.toThrow(RangeError);
    await expect(playMatchWithWorkers(options(1.5))).rejects.toThrow(RangeError);
  });

  it('refuses an unknown agents-module id before it starts a worker, and takes no path in its place', async () => {
    for (const id of ['nope', '', '__proto__', 'constructor', '../test/fixtures/match-runner-agents.ts']) {
      await expect(playMatchWithWorkers({ ...options(1), agentsModule: id })).rejects.toThrow(/unknown agents module/);
    }
    await expect(playMatchWithWorkers({ ...options(1), agentsModule: 'nope' })).rejects.toThrow(TypeError);
    expect(AGENTS_MODULE_IDS).not.toContain(AGENTS_MODULE);
  });

  it('rejects when a worker dies', async () => {
    await expect(playMatchWithWorkers(options(2, { dieOnCreate: true }))).rejects.toThrow(/exited with code 3/);
  }, 60_000);

  it('rejects when playMatch throws a MatchError in a worker', async () => {
    await expect(playMatchWithWorkers(options(2, { throwOnStart: true }))).rejects.toThrow(/MatchError: playMatch: pair \d+ game 0: .*start failed/);
  }, 60_000);
});
