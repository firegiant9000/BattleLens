import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildResultManifest, toFormatId } from '@battlelens/core';
import type { FormatId, Seed } from '@battlelens/core';
import { seed4 } from '@battlelens/testkit';
import { buildPositions, measureEvaluations, measurePlayouts, measureSnapshotRestore, teamsFor } from './measure.js';
import { createResultFolder, resultFolderName, writeResultFile } from './results.js';

const WORKER_PATH = fileURLToPath(new URL('./worker.ts', import.meta.url));
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export interface WorkerProcessesRecord {
  processes: number;
  playouts: number;
  failed: number;
  ended: number;
  decisions: number;
  turns: number;
  wallMs: number;
  /** One entry per worker, in order; null for a worker that failed. */
  workerMs: (number | null)[];
  /** Indexes of the workers that failed. */
  failedWorkers: number[];
  /** What each worker wrote to stderr, trimmed. Text there on a successful exit is not an error. */
  stderr: string[];
}

export interface RunWorkerProcessesOptions {
  readonly repoRoot: string;
  readonly format: FormatId;
  readonly seeds: readonly number[];
  readonly processes: number;
  /** A worker still running after this long is killed and counted as failed. Default 10 minutes. */
  readonly timeoutMs?: number;
}

interface WorkerOutput {
  record: { playouts: number; failed: number; ended: number; decisions: number; turns: number; elapsedMs: number };
  errors: string[];
}

type WorkerResult = { stderr: string } & ({ ok: true; output: WorkerOutput } | { ok: false; error: Error });

function isCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Returns the parsed worker output, or a description of what is wrong with it. */
export function parseWorkerOutput(stdout: string): WorkerOutput | string {
  const lines = stdout.split('\n').filter((line) => line.trim() !== '');
  if (lines.length !== 1) return `expected one line of JSON on stdout, got ${lines.length} lines`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(lines[0] as string);
  } catch (error) {
    return `stdout is not JSON: ${(error as Error).message}`;
  }
  const { record, errors } = (parsed ?? {}) as { record?: Record<string, unknown> | null; errors?: unknown };
  if (
    typeof record !== 'object' ||
    record === null ||
    !['playouts', 'failed', 'ended', 'decisions', 'turns'].every((field) => isCount(record[field])) ||
    typeof record['elapsedMs'] !== 'number' ||
    !Number.isFinite(record['elapsedMs']) ||
    record['elapsedMs'] < 0 ||
    !Array.isArray(errors) ||
    !errors.every((message) => typeof message === 'string')
  ) {
    return 'stdout JSON does not have the shape { record, errors } with counts and elapsedMs as non-negative numbers';
  }
  return { record: record as WorkerOutput['record'], errors: errors as string[] };
}

function runOneWorker(
  repoRoot: string,
  index: number,
  format: FormatId,
  seeds: readonly number[],
  timeoutMs: number,
): Promise<WorkerResult> {
  return new Promise((resolvePromise) => {
    const job = JSON.stringify({ format, seeds });
    const child = spawn(process.execPath, ['--import', 'tsx', WORKER_PATH, job], {
      cwd: repoRoot,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let stdout = '';
    let stderr = '';
    let settled = false;
    const settle = (result: WorkerResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      settle({
        ok: false,
        stderr: stderr.trim(),
        error: new Error(`worker ${index} timed out after ${timeoutMs} ms and was killed; stderr: ${stderr.trim() || '(empty)'}`),
      });
    }, timeoutMs);
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (cause) => {
      settle({
        ok: false,
        stderr: stderr.trim(),
        error: new Error(`worker ${index} could not be started: ${cause.message}`, { cause }),
      });
    });
    // 'close' and not 'exit': it comes after the pipes are drained.
    child.on('close', (code, signal) => {
      const text = stderr.trim();
      const detail = `stderr: ${text === '' ? '(empty)' : text}`;
      const fail = (message: string): void => settle({ ok: false, stderr: text, error: new Error(`${message}; ${detail}`) });
      if (signal !== null) return fail(`worker ${index} was ended by signal ${signal}`);
      if (code !== 0) return fail(`worker ${index} exited with code ${code}`);
      const output = parseWorkerOutput(stdout);
      if (typeof output === 'string') return fail(`worker ${index} printed bad output (${output})`);
      if (output.errors.length > 0) {
        const messages = output.errors.map((message) => `  ${message}`).join('\n');
        return fail(`worker ${index} reported ${output.errors.length} errors:\n${messages}`);
      }
      settle({ ok: true, stderr: text, output });
    });
  });
}

/**
 * Splits the seeds round-robin over `processes` worker processes started at the same moment and adds
 * up their counts. wallMs includes process start-up. A worker that fails is an error and adds no numbers.
 */
export async function runWorkerProcesses(
  options: RunWorkerProcessesOptions,
): Promise<{ record: WorkerProcessesRecord; errors: Error[] }> {
  const { repoRoot, format, seeds, processes, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  if (!Number.isInteger(processes) || processes < 1 || processes > seeds.length) {
    throw new RangeError(`processes must be an integer from 1 to the number of seeds (${seeds.length}), got ${processes}`);
  }
  // Node treats a timer delay outside 1..2^31-1 as 1 ms, which would kill every worker at once.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError(`timeoutMs must be an integer from 1 to 2147483647, got ${timeoutMs}`);
  }
  const chunks: number[][] = Array.from({ length: processes }, () => []);
  seeds.forEach((seed, i) => chunks[i % processes]!.push(seed));

  const start = performance.now();
  const results = await Promise.all(chunks.map((chunk, index) => runOneWorker(repoRoot, index, format, chunk, timeoutMs)));
  const wallMs = performance.now() - start;

  const record: WorkerProcessesRecord = {
    processes,
    playouts: 0,
    failed: 0,
    ended: 0,
    decisions: 0,
    turns: 0,
    wallMs,
    workerMs: [],
    failedWorkers: [],
    stderr: results.map((result) => result.stderr),
  };
  const errors: Error[] = [];
  results.forEach((result, index) => {
    if (!result.ok) {
      errors.push(result.error);
      record.failedWorkers.push(index);
      record.workerMs.push(null);
      return;
    }
    const { record: counts } = result.output;
    record.playouts += counts.playouts;
    record.failed += counts.failed;
    record.ended += counts.ended;
    record.decisions += counts.decisions;
    record.turns += counts.turns;
    record.workerMs.push(counts.elapsedMs);
  });
  return { record, errors };
}

export interface Sizes {
  positionsPerFormat: number;
  snapshotIterations: number;
  seedsPerJointAction: number;
  playoutsPerFormat: number;
  workerPlayouts: number;
}

export const SIZES: Sizes = {
  positionsPerFormat: 4,
  snapshotIterations: 200,
  seedsPerJointAction: 4,
  playoutsPerFormat: 40,
  workerPlayouts: 120,
};

export const FORMATS: readonly FormatId[] = [toFormatId('gen9ou'), toFormatId('gen9randombattle')];

const FIRST_POSITION_SEED: Readonly<Record<string, number>> = { gen9ou: 4100, gen9randombattle: 4300 };
const FIRST_WORKER_SEED = 1000;
const WORKER_FORMAT = toFormatId('gen9randombattle');

export interface RunThroughputOptions {
  readonly repoRoot: string;
  readonly resultsRoot: string;
  readonly at: Date;
  readonly sizes: Sizes;
  readonly command: readonly string[];
}

function validateSizes(sizes: Sizes): void {
  for (const [name, value] of Object.entries(sizes)) {
    if (!Number.isInteger(value) || value < 1) throw new RangeError(`sizes.${name} must be a positive integer, got ${value}`);
  }
  if (sizes.workerPlayouts < 2) {
    throw new RangeError(`sizes.workerPlayouts must be at least 2 so that two worker processes each get a seed, got ${sizes.workerPlayouts}`);
  }
}

function range(first: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => first + i);
}

/** A rate, or n/a: with nothing counted, no time, or any failure in the stage, a number would mislead. */
function rate(count: number, ms: number, failures: number, digits: number): string {
  if (failures > 0) return `n/a (${failures} failed)`;
  if (count === 0 || !(ms > 0)) return 'n/a';
  const value = count / (ms / 1000);
  const text =
    digits === 0
      ? Math.round(value).toLocaleString('en-US')
      : value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${text} per second`;
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(2);
}

function whole(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function message(error: Error): string {
  const cause = error.cause instanceof Error ? error.cause.message : undefined;
  return cause === undefined || error.message.includes(cause) ? error.message : `${error.message}: ${cause}`;
}

/** Measures snapshot/restore, one-turn evaluations, in-process playouts and worker processes; writes manifest.json, raw.json and output.txt. */
export async function runThroughput(options: RunThroughputOptions): Promise<{ folder: string; lines: string[]; errors: Error[] }> {
  const { repoRoot, resultsRoot, at, sizes, command } = options;
  validateSizes(sizes);

  const playoutSeeds = range(1, sizes.playoutsPerFormat);
  const workerSeeds = range(FIRST_WORKER_SEED, sizes.workerPlayouts);
  const seeds: Record<string, Seed[]> = {};
  // Candidates: games are played from the first seed on until enough positions are found.
  for (const format of FORMATS) {
    seeds[`positionGameCandidates-${format}`] = range(FIRST_POSITION_SEED[format] as number, sizes.positionsPerFormat * 20).map(seed4);
  }
  seeds['evaluations'] = range(0, sizes.seedsPerJointAction).map((s) => seed4(90000 + s * 13));
  seeds['playouts'] = playoutSeeds.map(seed4);
  seeds['workers'] = workerSeeds.map(seed4);

  // Built before the folder exists, so git.dirty describes the measured tree and not this run's output.
  const manifest = buildResultManifest({ repoRoot, command, seeds, packages: ['pokemon-showdown', 'tsx'] });
  // Throws when the folder exists: nothing is measured and nothing is written.
  const folder = createResultFolder(resultsRoot, resultFolderName(at, 'throughput'));

  const errors: Error[] = [];
  const lines: string[] = [];
  const formats: Record<string, unknown> = {};
  const cpu = manifest.cpu;
  lines.push(
    `throughput benchmark, commit ${manifest.git.commit.slice(0, 7)} (${manifest.git.dirty ? 'dirty tree' : 'clean tree'}), Node ${manifest.node}, ${cpu.model}, ${cpu.logicalCores} logical cores`,
  );

  /** Runs one stage; whatever it throws is recorded under the stage name and the run goes on. */
  async function stage<T>(name: string, run: () => T | Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (error) {
      errors.push(new Error(`${name} failed: ${message(error instanceof Error ? error : new Error(String(error)))}`, { cause: error }));
      return null;
    }
  }

  for (const format of FORMATS) {
    const built = await stage(`${format} positions`, () => {
      const result = buildPositions({
        format,
        teams: teamsFor(format),
        count: sizes.positionsPerFormat,
        firstSeed: FIRST_POSITION_SEED[format] as number,
      });
      errors.push(...result.errors);
      return result;
    });
    const positions = built?.record.positions ?? [];
    const restoreResult = await stage(`${format} snapshot/restore`, () => {
      const result = measureSnapshotRestore(positions, sizes.snapshotIterations);
      errors.push(...result.errors);
      return result;
    });
    const evalResult = await stage(`${format} evaluations`, () => {
      const result = measureEvaluations(positions, sizes.seedsPerJointAction);
      errors.push(...result.errors);
      return result;
    });
    const playoutResult = await stage(`${format} playouts`, () => {
      const result = measurePlayouts({ format, teams: teamsFor(format), seeds: playoutSeeds });
      errors.push(...result.errors);
      return result;
    });

    formats[format] = {
      positions: built
        ? positions.map((p) => ({ game: p.game, decisions: p.decisions, turn: p.turn, snapshotChars: p.snapshot.length }))
        : null,
      gamesTried: built ? built.record.gamesTried : null,
      snapshotRestore: restoreResult ? restoreResult.record : null,
      evaluations: evalResult ? evalResult.record : null,
      playouts: playoutResult ? playoutResult.record : null,
    };

    if (!built) lines.push(`${format}: positions n/a (stage failed)`);
    if (!restoreResult) {
      lines.push(`${format}: snapshot and restore n/a (stage failed)`);
    } else {
      const entries = restoreResult.record.perPosition;
      const n = entries.length;
      const stageFailures = restoreResult.errors.length;
      const iterations = entries.reduce((sum, e) => sum + e.iterations, 0);
      const perOp = (ms: number): string =>
        stageFailures > 0 ? `n/a (${stageFailures} failed)` : iterations === 0 ? 'n/a' : `${(ms / iterations).toFixed(2)} ms`;
      const snapshotMs = entries.reduce((sum, e) => sum + e.snapshotMs, 0);
      const restoreMs = entries.reduce((sum, e) => sum + e.restoreMs, 0);
      const chars = n === 0 ? 'n/a' : `about ${whole(entries.reduce((sum, e) => sum + e.snapshotChars, 0) / n)}`;
      lines.push(
        `${format}: snapshot ${perOp(snapshotMs)}, restore ${perOp(restoreMs)} (mean over ${n} positions x ${sizes.snapshotIterations}); snapshot ${chars} characters`,
      );
    }
    if (!evalResult) {
      lines.push(`${format}: one-turn evaluations n/a (stage failed)`);
    } else {
      const evals = evalResult.record.perPosition;
      const count = evals.reduce((sum, e) => sum + e.evaluations, 0);
      const ms = evals.reduce((sum, e) => sum + e.elapsedMs, 0);
      lines.push(
        `${format}: ${whole(count)} one-turn evaluations in ${seconds(ms)} s = ${rate(count, ms, evalResult.errors.length, 0)} (restore + reseed + one joint action + status)`,
      );
    }
    if (!playoutResult) {
      lines.push(`${format}: random playouts n/a (stage failed)`);
    } else {
      const p = playoutResult.record;
      const failures = p.failed > 0 ? p.failed : playoutResult.errors.length;
      lines.push(
        `${format}: ${whole(p.playouts)} random playouts in ${seconds(p.elapsedMs)} s = ${rate(p.playouts, p.elapsedMs, failures, 1)} (${whole(p.decisions)} decisions, ${rate(p.decisions, p.elapsedMs, failures, 0)})`,
      );
    }
  }

  const workers: (WorkerProcessesRecord | null)[] = [];
  for (const processes of [1, 2]) {
    workers.push(
      await stage(`worker processes x${processes}`, async () => {
        const result = await runWorkerProcesses({ repoRoot, format: WORKER_FORMAT, seeds: workerSeeds, processes });
        errors.push(...result.errors);
        return result.record;
      }),
    );
  }
  const [one, two] = workers;
  const workerFailures = (w: WorkerProcessesRecord): number => w.failedWorkers.length;
  if (!one) {
    lines.push('worker processes x1: n/a (stage failed)');
  } else {
    lines.push(
      `worker processes x1: ${whole(one.playouts)} playouts in ${seconds(one.wallMs)} s including start-up = ${rate(one.playouts, one.wallMs, workerFailures(one), 1)}`,
    );
  }
  if (!two) {
    lines.push('worker processes x2: n/a (stage failed)');
  } else {
    const failures = workerFailures(two) + (one ? workerFailures(one) : 0);
    let speedup = 'n/a (stage failed)';
    if (one) {
      speedup =
        failures > 0
          ? `n/a (${failures} failed)`
          : one.playouts === 0 || two.playouts === 0 || !(one.wallMs > 0) || !(two.wallMs > 0)
            ? 'n/a'
            : `${(two.playouts / two.wallMs / (one.playouts / one.wallMs)).toFixed(2)} times the rate of one process`;
    }
    lines.push(
      `worker processes x2: ${whole(two.playouts)} playouts in ${seconds(two.wallMs)} s including start-up = ${rate(two.playouts, two.wallMs, workerFailures(two), 1)}; speed-up ${speedup}`,
    );
  }

  const errorMessages = errors.map(message);
  lines.push(`errors: ${errors.length}`);
  for (const text of errorMessages) lines.push(`  ${text}`);

  const raw = { suite: 'throughput', resultsRoot: resolve(resultsRoot), sizes, formats, workers, errors: errorMessages };
  writeResultFile(folder, 'manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  writeResultFile(folder, 'raw.json', `${JSON.stringify(raw, null, 2)}\n`);
  writeResultFile(folder, 'output.txt', `${lines.join('\n')}\n`);
  return { folder, lines, errors };
}
