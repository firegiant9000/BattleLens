import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { movesFirst, random } from '@battlelens/agents';
import { oracleMaxDamage } from '@battlelens/oracle-agents';
import { playMatch, provenanceOf, replayGame } from '@battlelens/arena';
import type { GameRecord, OracleAgent, PairStatistics } from '@battlelens/arena';
import { resultFolderName } from '../suites/throughput/results.js';
import { buildResultManifest } from '@battlelens/core';
import type { PlayerAgent } from '@battlelens/core';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { FORMAT, MATCHES, runBaseline, writeLabelFolder } from '../suites/baseline/suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runPath = join(repoRoot, 'bench', 'suites', 'baseline', 'run.ts');
const AT = new Date('2026-12-03T00:00:00Z');
const SALT = '00112233445566778899aabbccddeeff';
const OTHER_SALT = 'ffeeddccbbaa99887766554433221100';

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-baseline-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function lines(path: string): GameRecord[] {
  const text = readFileSync(path, 'utf8');
  expect(text.endsWith('\n')).toBe(true);
  return text
    .slice(0, -1)
    .split('\n')
    .map((line) => JSON.parse(line) as GameRecord);
}

/** Behaves as random but throws at its third decision of every game; the counter lives in the closure `start` returns. */
const faulty: PlayerAgent = {
  kind: 'player',
  info: { id: 'faulty-test', version: '1', settings: {}, datasets: [] },
  start(game) {
    const decide = random.start(game);
    let calls = 0;
    return (obs) => {
      calls += 1;
      if (calls === 3) throw new Error('faulty agent');
      return decide(obs);
    };
  },
};

describe('baseline suite', () => {
  it('writes a player folder and an oracle folder, three files each', { timeout: 120_000 }, () => {
    const root = join(scratch, 'both');
    const result = runBaseline({ repoRoot, resultsRoot: root, at: AT, pairs: 2, command: ['test'], salt: SALT });
    const player = result.folders.player as string;
    const oracle = result.folders.oracle as string;
    expect(player.replaceAll('\\', '/')).toMatch(/\/player\/20261203T000000Z-baseline$/);
    expect(oracle.replaceAll('\\', '/')).toMatch(/\/oracle\/20261203T000000Z-baseline$/);
    for (const folder of [player, oracle]) {
      expect(readdirSync(folder).sort()).toEqual(['games.jsonl', 'manifest.json', 'summary.json']);
    }
    const playerRecords = lines(join(player, 'games.jsonl'));
    const oracleRecords = lines(join(oracle, 'games.jsonl'));
    expect(playerRecords).toHaveLength(4);
    expect(oracleRecords).toHaveLength(8);
    expect(playerRecords.every((r) => r.label === 'player')).toBe(true);
    expect(oracleRecords.every((r) => r.label === 'oracle')).toBe(true);
    for (const record of [...playerRecords, ...oracleRecords]) {
      expect(replayGame(record)).toEqual([]);
      expect(record.compromised).toBeNull();
    }
    const playerSummary = JSON.parse(readFileSync(join(player, 'summary.json'), 'utf8')) as PairStatistics[];
    const oracleSummary = JSON.parse(readFileSync(join(oracle, 'summary.json'), 'utf8')) as PairStatistics[];
    expect(playerSummary).toHaveLength(1);
    expect(oracleSummary).toHaveLength(2);
    for (const s of [...playerSummary, ...oracleSummary]) expect(s.pairs.played).toBe(2);
    expect(result.lines).toHaveLength(MATCHES.length);
    const manifest = JSON.parse(readFileSync(join(player, 'manifest.json'), 'utf8')) as { seeds: { battle: unknown[]; teams: unknown[] }; salt: string };
    expect(manifest.seeds.battle).toHaveLength(2);
    expect(manifest.seeds.teams).toHaveLength(4);
    expect(manifest.salt).toBe(SALT);
    const oracleManifest = JSON.parse(readFileSync(join(oracle, 'manifest.json'), 'utf8')) as { salt: string };
    expect(oracleManifest.salt).toBe(SALT);
  });

  it('draws a random salt when none is given, writes it to the manifest, and the same salt reproduces the records', { timeout: 120_000 }, () => {
    const matches = [{ agents: [movesFirst, random] as const }];
    const run = (name: string, salt?: string) => {
      const result = runBaseline({
        repoRoot,
        resultsRoot: join(scratch, name),
        at: AT,
        pairs: 1,
        command: ['test'],
        matches,
        ...(salt === undefined ? {} : { salt }),
      });
      const folder = result.folders.player as string;
      const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as { salt: string };
      return { salt: manifest.salt, records: lines(join(folder, 'games.jsonl')) };
    };
    const drawn = run('salt-drawn');
    expect(drawn.salt).toMatch(/^[0-9a-f]{32}$/);
    const again = run('salt-again', drawn.salt);
    expect(again.records).toEqual(drawn.records);
    const other = run('salt-other', SALT === drawn.salt ? OTHER_SALT : SALT);
    expect(other.records.map((r) => r.agents.p1.seed)).not.toEqual(drawn.records.map((r) => r.agents.p1.seed));
  });

  it('refuses to write into an existing folder and plays nothing', () => {
    let started = 0;
    const spy: PlayerAgent = {
      kind: 'player',
      info: { id: 'spy-test', version: '1', settings: {}, datasets: [] },
      start() {
        started += 1;
        throw new Error('the spy must never start');
      },
    };
    const oracleSpy: OracleAgent = {
      kind: 'oracle',
      info: { id: 'oracle-spy-test', version: '1', settings: {}, datasets: [] },
      start() {
        started += 1;
        throw new Error('the oracle spy must never start');
      },
    };
    const stamp = resultFolderName(AT, 'baseline');
    for (const [name, label, matches] of [
      ['player exists', 'player', [{ agents: [spy, random] as const }]],
      ['oracle exists', 'oracle', [{ agents: [spy, random] as const }, { agents: [oracleSpy, random] as const }]],
    ] as const) {
      const root = join(scratch, `twice-${name}`);
      mkdirSync(join(root, label, stamp), { recursive: true });
      expect(() => runBaseline({ repoRoot, resultsRoot: root, at: AT, pairs: 1, command: ['test'], matches })).toThrow(
        /refusing to write into/,
      );
      expect(started).toBe(0);
      expect(readdirSync(join(root, label, stamp))).toEqual([]);
    }
  });

  it('fails before playing when the results root cannot be created', () => {
    let started = 0;
    const spy: PlayerAgent = {
      kind: 'player',
      info: { id: 'spy-test', version: '1', settings: {}, datasets: [] },
      start() {
        started += 1;
        throw new Error('the spy must never start');
      },
    };
    const root = join(scratch, 'blocked');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'player'), 'a file where the label folder should be');
    expect(() =>
      runBaseline({ repoRoot, resultsRoot: root, at: AT, pairs: 1, command: ['test'], matches: [{ agents: [spy, random] }] }),
    ).toThrow();
    expect(started).toBe(0);
  });

  it('refuses a bad salt before creating any folder', () => {
    const root = join(scratch, 'bad-salt');
    for (const salt of ['abc', 'ABCDEF0123456789ABCDEF0123456789']) {
      expect(() => runBaseline({ repoRoot, resultsRoot: root, at: AT, pairs: 1, command: ['test'], salt })).toThrow(
        /salt must be exactly 32 lowercase hex/,
      );
    }
    expect(existsSync(root)).toBe(false);
  });

  it('run.ts exits 1 and refuses before playing when the folder exists', { timeout: 120_000 }, () => {
    const root = join(scratch, 'cli-existing');
    mkdirSync(join(root, 'player', resultFolderName(AT, 'baseline')), { recursive: true });
    const out = spawnSync(
      process.execPath,
      ['--import', 'tsx', runPath, '--results-dir', root, '--stamp', '20261203T000000Z', '--pairs', '1'],
      { cwd: repoRoot, shell: false, encoding: 'utf8', timeout: 110_000 },
    );
    if (out.error) throw out.error;
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('refusing');
  });

  it('refuses a record in the wrong folder', { timeout: 60_000 }, () => {
    const root = join(scratch, 'wrong');
    const manifest = buildResultManifest({ repoRoot, command: ['test'], seeds: {}, packages: ['tsx'] });
    const seeds = [seed4(1), seed4(2)];
    const [oracleRecord] = playMatch({
      format: FORMAT,
      agents: [oracleMaxDamage, random],
      pairs: [
        {
          seed: seed4(3),
          teams: {
            p1: { packed: generateTeam(FORMAT, seeds[0]!), source: { kind: 'generated', seed: seeds[0]! } },
            p2: { packed: generateTeam(FORMAT, seeds[1]!), source: { kind: 'generated', seed: seeds[1]! } },
          },
        },
      ],
      provenance: provenanceOf(manifest),
      salt: SALT,
    });
    expect(() => writeLabelFolder(root, 'player', AT, manifest, [oracleRecord as GameRecord], [])).toThrow(/label/);
    expect(existsSync(join(root, 'player'))).toBe(false);
  });

  it('counts a compromised game and still succeeds', { timeout: 120_000 }, () => {
    const root = join(scratch, 'faulty');
    const result = runBaseline({
      repoRoot,
      resultsRoot: root,
      at: AT,
      pairs: 2,
      command: ['test'],
      matches: [{ agents: [faulty, random] }],
      salt: SALT,
    });
    const summary = JSON.parse(readFileSync(join(result.folders.player as string, 'summary.json'), 'utf8')) as PairStatistics[];
    expect(summary[0]!.compromisedGames['agent-error']).toBeGreaterThan(0);
    expect(summary[0]!.pairs.incomplete).toBeGreaterThan(0);
    const by = summary[0]!.compromisedBy;
    expect(by.agent).toBeGreaterThan(0);
    const total = Object.values(summary[0]!.compromisedGames).reduce((a, b) => a + b, 0);
    expect(by.agent + by.opponent + by.arena).toBe(total);
    expect(result.lines[0]).toContain('agent-error');
    expect(result.lines[0]).toContain('no complete pair');
  });

  it('run.ts exits 2 for a bad argument', { timeout: 120_000 }, () => {
    for (const args of [
      ['--pairs', 'x'],
      ['--pairs', '0'],
      ['--bogus'],
      ['--salt', 'abc'],
      ['--salt', 'ABCDEF0123456789ABCDEF0123456789'],
      ['--salt', '0123456789abcdef0123456789abcdeg'],
      ['--salt'],
    ]) {
      const out = spawnSync(process.execPath, ['--import', 'tsx', runPath, ...args], {
        cwd: repoRoot,
        shell: false,
        encoding: 'utf8',
        timeout: 110_000,
      });
      if (out.error) throw out.error;
      expect(out.status).toBe(2);
    }
  });
});
