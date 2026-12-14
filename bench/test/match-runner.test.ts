import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pairStatistics, playMatch } from '@battlelens/arena';
import type { Provenance } from '@battlelens/arena';
import { random } from '@battlelens/agents';
import { toFormatId } from '@battlelens/core';
import type { PlayerAgent } from '@battlelens/core';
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

// 'steady' plays as random; 'faulty' plays as random but answers an unlisted action at its third decision in
// every game whose own seed is divisible by 3. It keeps nothing across games, so a record depends on the
// game's seeds alone. The same function is used in-process and, as source text, in the worker entry below.
function makeCreateAgent(random: PlayerAgent) {
  return (id: string, context: { settings: Record<string, unknown> }): PlayerAgent => {
    const settings = context.settings;
    if (settings.dieOnCreate) process.exit(3);
    return {
      kind: 'player',
      info: { id, version: '1', settings: {}, datasets: [] },
      start(game) {
        if (settings.throwOnStart) throw new Error('start failed');
        const decide = random.start(game);
        let calls = 0;
        const bad = id === 'faulty' && game.seed % 3 === 0;
        return (observation) => {
          calls += 1;
          if (bad && calls === 3) return { kind: 'move', slot: 9 } as never;
          return decide(observation);
        };
      },
    };
  };
}

const urlOf = (path: string) => pathToFileURL(join(process.cwd(), path)).href;
const ENTRY_SOURCE = `
import { random } from ${JSON.stringify(urlOf('packages/agents/src/index.ts'))};
import { serveMatchJob } from ${JSON.stringify(urlOf('bench/suites/shared/match-worker.ts'))};
serveMatchJob((${makeCreateAgent.toString()})(random));
`;

let folder: string;
let workerEntry: string;
const createAgent = makeCreateAgent(random);

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'match-runner-'));
  workerEntry = join(folder, 'entry.mjs');
  writeFileSync(workerEntry, ENTRY_SOURCE);
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

function options(workers: number, settings: Record<string, unknown> = {}) {
  return {
    format: FORMAT,
    workerEntry,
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

  it('refuses a worker entry that is not an absolute path to an existing script', async () => {
    await expect(playMatchWithWorkers({ ...options(1), workerEntry: 'entry.ts' })).rejects.toThrow(TypeError);
    await expect(playMatchWithWorkers({ ...options(1), workerEntry: join(folder, 'missing.mjs') })).rejects.toThrow(TypeError);
    await expect(playMatchWithWorkers({ ...options(1), workerEntry: join(folder, 'x.txt') })).rejects.toThrow(TypeError);
  });

  it('rejects when a worker dies', async () => {
    await expect(playMatchWithWorkers(options(2, { dieOnCreate: true }))).rejects.toThrow(/exited with code 3/);
  }, 60_000);

  it('rejects when playMatch throws a MatchError in a worker', async () => {
    await expect(playMatchWithWorkers(options(2, { throwOnStart: true }))).rejects.toThrow(/MatchError: playMatch: pair \d+ game 0: .*start failed/);
  }, 60_000);
});
