import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import { measurePlayouts, teamsFor } from '../suites/throughput/measure.js';
import { FORMATS, runThroughput, runWorkerProcesses } from '../suites/throughput/suite.js';
import type { Sizes } from '../suites/throughput/suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const workerPath = join(repoRoot, 'bench', 'suites', 'throughput', 'worker.ts');
const runPath = join(repoRoot, 'bench', 'suites', 'throughput', 'run.ts');
const LONG = { timeout: 120_000 };
const TINY: Sizes = { positionsPerFormat: 1, snapshotIterations: 2, seedsPerJointAction: 1, playoutsPerFormat: 1, workerPlayouts: 2 };
const randomBattle = toFormatId('gen9randombattle');

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-suite-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function freshDir(name: string): string {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function node(script: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], {
    cwd: repoRoot,
    shell: false,
    encoding: 'utf8',
    timeout: 110_000,
  });
  // A timed-out or unstartable child is a failure of the test, whatever else it printed.
  if (result.error) throw result.error;
  return result;
}

describe('runWorkerProcesses', () => {
  const seeds = [1000, 1001, 1002, 1003];

  it('gives the same counts with 1 and 2 processes, equal to the in-process run', LONG, async () => {
    const inProcess = measurePlayouts({ format: randomBattle, teams: teamsFor(randomBattle), seeds }).record;
    for (const processes of [1, 2]) {
      const result = await runWorkerProcesses({ repoRoot, format: randomBattle, seeds, processes });
      expect(result.errors).toEqual([]);
      expect(result.record.processes).toBe(processes);
      expect(result.record.playouts).toBe(4);
      expect(result.record.ended).toBe(4);
      expect(result.record.workerMs).toHaveLength(processes);
      expect(result.record.decisions).toBe(inProcess.decisions);
      expect(result.record.turns).toBe(inProcess.turns);
    }
  });

  it('reports a failing worker as an error, not as zeros hidden in the sums', LONG, async () => {
    const result = await runWorkerProcesses({ repoRoot, format: toFormatId('gen9nationaldex'), seeds, processes: 2 });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.record.playouts).toBe(0);
    expect(result.record.failedWorkers).toEqual([0, 1]);
    expect(result.record.stderr).toHaveLength(2);
  });

  it('throws RangeError for a process count that is not an integer from 1 to the number of seeds', async () => {
    for (const processes of [0, 1.5, seeds.length + 1]) {
      await expect(runWorkerProcesses({ repoRoot, format: randomBattle, seeds, processes })).rejects.toBeInstanceOf(RangeError);
    }
    for (const timeoutMs of [0, -1, Number.NaN, 1.5, 2_147_483_648]) {
      await expect(runWorkerProcesses({ repoRoot, format: randomBattle, seeds, processes: 1, timeoutMs })).rejects.toBeInstanceOf(
        RangeError,
      );
    }
  });
});

describe('worker.ts', () => {
  it('prints one JSON line for a valid job', LONG, () => {
    const result = node(workerPath, [JSON.stringify({ format: 'gen9randombattle', seeds: [1000] })]);
    expect(result.status).toBe(0);
    const lines = result.stdout.split('\n').filter((line) => line !== '');
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] as string) as { record: { playouts: number }; errors: string[] };
    expect(parsed.record.playouts).toBe(1);
    expect(parsed.errors).toEqual([]);
  });

  it('exits 2 with nothing on stdout for a missing or malformed job', LONG, () => {
    const jobs: string[][] = [
      [],
      ['not json'],
      ['{"format":"gen9ou"}'],
      ['{"format":"gen9ou","seeds":[1.5]}'],
      ['{"format":"GEN9OU","seeds":[1]}'],
      ['{"format":"gen9xyz","seeds":[1]}'],
    ];
    for (const job of jobs) {
      const result = node(workerPath, job);
      expect(result.status, JSON.stringify(job)).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).not.toBe('');
    }
  });
});

describe('runThroughput', () => {
  const root = join(scratch, 'results');
  const at = new Date('2026-01-02T03:04:05Z');
  const command = ['node', 'run.ts', '--test'];
  const names = ['manifest.json', 'output.txt', 'raw.json'];
  let folder = '';
  let lines: string[] = [];

  it('measures at tiny sizes and writes manifest.json, raw.json and output.txt', LONG, async () => {
    const result = await runThroughput({ repoRoot, resultsRoot: root, at, sizes: TINY, command });
    expect(result.errors).toEqual([]);
    folder = result.folder;
    lines = result.lines;
    expect(folder).toBe(join(root, '20260102T030405Z-throughput'));
    expect(readdirSync(folder).sort()).toEqual(names);

    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as {
      command: string[];
      git: { commit: string };
      packages: Record<string, string>;
      seeds: Record<string, unknown>;
    };
    expect(manifest.command).toEqual(command);
    expect(manifest.git.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.packages['pokemon-showdown']).toBe('0.11.11');
    for (const group of ['positionGameCandidates-gen9ou', 'positionGameCandidates-gen9randombattle', 'evaluations', 'playouts', 'workers']) {
      expect(manifest.seeds[group], group).toBeDefined();
    }

    const raw = JSON.parse(readFileSync(join(folder, 'raw.json'), 'utf8')) as {
      formats: Record<
        string,
        { positions: unknown[]; evaluations: { perPosition: { p1Actions: number; p2Actions: number; evaluations: number }[] }; playouts: { playouts: number } }
      >;
      workers: { processes: number; playouts: number }[];
      errors: string[];
    };
    for (const format of FORMATS) {
      const entry = raw.formats[format]!;
      expect(entry.positions).toHaveLength(1);
      const evaluation = entry.evaluations.perPosition[0]!;
      expect(evaluation.evaluations).toBe(evaluation.p1Actions * evaluation.p2Actions * 1);
      expect(entry.playouts.playouts).toBe(1);
    }
    expect(raw.workers.map((w) => w.processes)).toEqual([1, 2]);
    expect(raw.workers.map((w) => w.playouts)).toEqual([2, 2]);
    expect(raw.errors).toEqual([]);

    const output = readFileSync(join(folder, 'output.txt'), 'utf8');
    expect(output).toBe(`${lines.join('\n')}\n`);
    for (const format of FORMATS) expect(output).toContain(`${format}: 1 random playouts`);
    expect(output).toContain('worker processes x1:');
    expect(output).toContain('worker processes x2:');
    expect(lines[lines.length - 1]).toBe('errors: 0');
    expect(output).not.toContain('Infinity');
    expect(output).not.toContain('NaN');
  });

  it('refuses to write into an existing result folder and measures nothing', LONG, async () => {
    expect(folder).not.toBe('');
    const before = names.map((name) => readFileSync(join(folder, name)));
    await expect(runThroughput({ repoRoot, resultsRoot: root, at, sizes: TINY, command })).rejects.toThrow(
      /refusing to write into .*already exists/,
    );
    expect(readdirSync(folder).sort()).toEqual(names);
    names.forEach((name, i) => expect(readFileSync(join(folder, name)).equals(before[i]!)).toBe(true));
    expect(readdirSync(root)).toEqual(['20260102T030405Z-throughput']);
  });
});

describe('runThroughput sizes', () => {
  it('rejects bad sizes before anything is created', async () => {
    const root = join(scratch, 'bad-sizes');
    const at = new Date('2026-01-02T03:04:05Z');
    const bad: Sizes[] = [
      { ...TINY, workerPlayouts: 1 },
      { ...TINY, positionsPerFormat: 0 },
      { ...TINY, snapshotIterations: 1.5 },
      { ...TINY, playoutsPerFormat: -1 },
      { ...TINY, seedsPerJointAction: Number.NaN },
    ];
    for (const sizes of bad) {
      await expect(runThroughput({ repoRoot, resultsRoot: root, at, sizes, command: ['x'] })).rejects.toBeInstanceOf(RangeError);
    }
    expect(existsSync(root) ? readdirSync(root) : []).toEqual([]);
  });
});

describe('run.ts', () => {
  it('refuses to write into an existing result folder and measures nothing', LONG, () => {
    const dir = freshDir('cli-existing');
    const existing = join(dir, '20260101T000000Z-throughput');
    mkdirSync(existing);
    writeFileSync(join(existing, 'sentinel.txt'), 'kept');
    const result = node(runPath, ['--results-dir', dir, '--stamp', '20260101T000000Z']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/refusing to write into .*already exists/);
    expect(readdirSync(existing)).toEqual(['sentinel.txt']);
    expect(readFileSync(join(existing, 'sentinel.txt'), 'utf8')).toBe('kept');
  });

  it('exits 2 and creates nothing for bad arguments', LONG, () => {
    const cases: string[][] = [['--bogus'], ['--results-dir'], ['--stamp', '2026-01-01'], ['--stamp', '20261340T000000Z'],
      ['--stamp', '20260230T000000Z'],
      ['--stamp', '20260101T240000Z'],
    ];
    for (const args of cases) {
      const dir = freshDir(`cli-bad-${args.join('').replace(/[^a-z0-9]/gi, '')}`);
      const full = args[0] === '--results-dir' ? args : ['--results-dir', dir, ...args];
      const result = node(runPath, full);
      expect(result.status, args.join(' ')).toBe(2);
      expect(result.stdout).toBe('');
      expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
    }
  });
});
