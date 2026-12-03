import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildPositions, measureEvaluations, measurePlayouts, measureSnapshotRestore } from '../suites/throughput/measure.js';
import { toFormatId } from '@battlelens/core';
import { parseWorkerOutput, runThroughput, runWorkerProcesses } from '../suites/throughput/suite.js';
import type { Sizes } from '../suites/throughput/suite.js';

// Spies around the real functions: they prove which measuring functions suite.ts actually called.
vi.mock('../suites/throughput/measure.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../suites/throughput/measure.js')>();
  return {
    ...real,
    buildPositions: vi.fn(real.buildPositions),
    measureSnapshotRestore: vi.fn(real.measureSnapshotRestore),
    measureEvaluations: vi.fn(real.measureEvaluations),
    measurePlayouts: vi.fn(real.measurePlayouts),
  };
});

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LONG = { timeout: 120_000 };
const TINY: Sizes = { positionsPerFormat: 1, snapshotIterations: 2, seedsPerJointAction: 1, playoutsPerFormat: 1, workerPlayouts: 2 };
const spies = [buildPositions, measureSnapshotRestore, measureEvaluations, measurePlayouts];
const names = ['manifest.json', 'output.txt', 'raw.json'];

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-refusal-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

type Raw = { formats: Record<string, Record<string, unknown>>; errors: string[] };

function readRaw(folder: string): Raw {
  return JSON.parse(readFileSync(join(folder, 'raw.json'), 'utf8')) as Raw;
}

describe('failures are recorded, not hidden', () => {
  const command = ['node', 'run.ts'];

  it('a stage that throws becomes null in raw.json and n/a in the summary, and the files are still written', LONG, async () => {
    vi.mocked(measureEvaluations).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const root = mkdtempSync(join(scratch, 'stage-'));
    const result = await runThroughput({ repoRoot, resultsRoot: root, at: new Date('2026-02-01T00:00:00Z'), sizes: TINY, command });
    expect(result.errors.some((e) => /gen9ou evaluations.*boom/.test(e.message))).toBe(true);
    expect(readdirSync(result.folder).sort()).toEqual(names);
    const raw = readRaw(result.folder);
    const broken = raw.formats['gen9ou']!;
    expect(broken['evaluations']).toBeNull();
    expect(broken['positions']).toHaveLength(1);
    expect(broken['snapshotRestore']).not.toBeNull();
    expect(broken['playouts']).not.toBeNull();
    expect(raw.formats['gen9randombattle']!['evaluations']).not.toBeNull();
    expect(raw.errors.some((e) => /gen9ou evaluations.*boom/.test(e))).toBe(true);
    const output = readFileSync(join(result.folder, 'output.txt'), 'utf8');
    expect(output).toContain('gen9ou: one-turn evaluations n/a (stage failed)');
    expect(output).toContain('errors: 1');
    expect(output).not.toContain('errors: 0');
  });

  it('a stage with failures prints n/a (N failed) instead of a rate', LONG, async () => {
    const actual = await vi.importActual<typeof import('../suites/throughput/measure.js')>('../suites/throughput/measure.js');
    vi.mocked(measurePlayouts).mockImplementationOnce((options) => {
      const real = actual.measurePlayouts(options);
      return { record: { ...real.record, failed: 1 }, errors: [new Error('injected failure')] };
    });
    const root = mkdtempSync(join(scratch, 'failed-'));
    const result = await runThroughput({ repoRoot, resultsRoot: root, at: new Date('2026-02-02T00:00:00Z'), sizes: TINY, command });
    const line = result.lines.find((l) => /^gen9ou: .*random playouts/.test(l));
    expect(line).toContain('n/a (1 failed)');
    expect(line).not.toContain(' per second');
    expect(result.errors.some((e) => e.message.includes('injected failure'))).toBe(true);
    expect(readRaw(result.folder).errors.some((e) => e.includes('injected failure'))).toBe(true);
  });
});

describe('parseWorkerOutput', () => {
  const good = { record: { playouts: 1, failed: 0, ended: 1, decisions: 5, turns: 3, elapsedMs: 12.5 }, errors: [] };
  const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
  const withRecord = (change: Record<string, unknown>) => line({ ...good, record: { ...good.record, ...change } });
  const { failed: _failed, ...withoutFailed } = good.record;

  it('accepts a valid line', () => {
    const parsed = parseWorkerOutput(line(good));
    expect(typeof parsed).toBe('object');
    expect(parsed).toEqual(good);
  });

  it('rejects anything else with a description', () => {
    const bad = [
      withRecord({ playouts: 1.5 }),
      withRecord({ decisions: -1 }),
      line({ ...good, record: withoutFailed }),
      withRecord({ elapsedMs: -1 }),
      withRecord({ elapsedMs: null }),
      line(good) + line(good),
      '',
      'not json\n',
    ];
    for (const text of bad) expect(typeof parseWorkerOutput(text), text).toBe('string');
  });
});

describe('worker timeout', () => {
  it('kills a worker that is still running and records the timeout', LONG, async () => {
    const seeds = [1000, 1001];
    const result = await runWorkerProcesses({ repoRoot, format: toFormatId('gen9randombattle'), seeds, processes: 1, timeoutMs: 1 });
    expect(result.record.failedWorkers).toEqual([0]);
    expect(result.record.playouts).toBe(0);
    expect(result.errors.some((e) => /timed out/.test(e.message))).toBe(true);
  });
});

describe('refusal measures nothing', () => {
  const at = new Date('2026-01-02T03:04:05Z');
  const command = ['node', 'run.ts'];
  let folder = '';

  it('control: a fresh run calls every measuring function', LONG, async () => {
    const result = await runThroughput({ repoRoot, resultsRoot: scratch, at, sizes: TINY, command });
    expect(result.errors).toEqual([]);
    folder = result.folder;
    for (const spy of spies) expect(vi.isMockFunction(spy) && spy.mock.calls.length).toBeGreaterThan(0);
  });

  it('refuses to write into an existing result folder and measures nothing', LONG, async () => {
    expect(folder).not.toBe('');
    const before = names.map((name) => readFileSync(join(folder, name)));
    for (const spy of spies) vi.mocked(spy).mockClear();
    await expect(runThroughput({ repoRoot, resultsRoot: scratch, at, sizes: TINY, command })).rejects.toThrow(
      /refusing to write into .*already exists/,
    );
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(readdirSync(folder).sort()).toEqual(names);
    names.forEach((name, i) => expect(readFileSync(join(folder, name)).equals(before[i]!)).toBe(true));
  });
});
