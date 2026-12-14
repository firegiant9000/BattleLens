import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pairStatistics, playMatch } from '@battlelens/arena';
import type { Agent, Provenance } from '@battlelens/arena';
import { toFormatId } from '@battlelens/core';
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
const PAIRS = 7; // 3 does not divide it
const BOOTSTRAP = 12345;

// An agents module written to a temporary folder: 'steady' plays as random; 'faulty' plays as random but
// answers an unlisted action at its third decision in every game whose own seed is divisible by 3. It keeps
// nothing across games, so a record depends on the game's seeds alone.
const agentsUrl = pathToFileURL(join(process.cwd(), 'packages/agents/src/index.ts')).href;
const MODULE_SOURCE = `
import { random } from ${JSON.stringify(agentsUrl)};
export function createAgent(id, context) {
  const settings = context.settings;
  if (settings.dieOnCreate) process.exit(3);
  const info = { id, version: '1', settings: {}, datasets: [] };
  return {
    kind: 'player',
    info,
    start(game) {
      if (settings.throwOnStart) throw new Error('start failed');
      const decide = random.start(game);
      let calls = 0;
      const bad = id === 'faulty' && game.seed % 3 === 0;
      return (observation) => {
        calls += 1;
        if (bad && calls === 3) return { kind: 'move', slot: 9 };
        return decide(observation);
      };
    },
  };
}
`;

let folder: string;
let agentsModule: string;
let createAgent: (id: string, context: { settings: Record<string, unknown> }) => Agent;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'match-runner-'));
  agentsModule = join(folder, 'agents.mjs');
  writeFileSync(agentsModule, MODULE_SOURCE);
  createAgent = ((await import(pathToFileURL(agentsModule).href)) as { createAgent: typeof createAgent }).createAgent;
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

function options(workers: number, settings: Record<string, unknown> = {}) {
  return {
    format: FORMAT,
    agentsModule,
    agentIds: ['faulty', 'steady'] as [string, string],
    settings,
    setTable: null,
    salt: SALT,
    provenance: PROVENANCE,
    pairs: pairsFor(FORMAT, 'tuning', PAIRS).pairs,
    workers,
    scored: 'faulty',
    bootstrapSeed: BOOTSTRAP,
  };
}

describe('playMatchWithWorkers', () => {
  it('gives the records and the statistics of one playMatch call with 1, 2 and 3 workers', async () => {
    const o = options(1);
    const reference = playMatch({
      format: FORMAT,
      agents: [createAgent('faulty', { settings: {} }), createAgent('steady', { settings: {} })],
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

  it('rejects when a worker dies', async () => {
    await expect(playMatchWithWorkers(options(2, { dieOnCreate: true }))).rejects.toThrow(/exited with code 3/);
  }, 60_000);

  it('rejects when playMatch throws a MatchError in a worker', async () => {
    await expect(playMatchWithWorkers(options(2, { throwOnStart: true }))).rejects.toThrow(/MatchError: playMatch: pair \d+ game 0: .*start failed/);
  }, 60_000);
});
