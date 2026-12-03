// Runs the whole reproduction gate in one command: typecheck, tests, preserved-bundle check, boundary check.
//
//   node scripts/repro.mjs [--full]              run the built-in steps (--full: the full test tier, not the smoke tier)
//   node scripts/repro.mjs --list [--full]       print the steps that would run as JSON and exit without running them
//   node scripts/repro.mjs --steps <file.json>   run the steps in the file instead (the runner self-test uses this)
//
// A steps file is a JSON array of { "name": <non-empty string>, "command": [<executable>, ...args] } with unique names.
// Every step runs even when an earlier one failed, so the summary always covers all of them. Steps run without a
// shell, so arguments reach the child literally. The built-in steps start Node on a JavaScript entry point and never
// `npm`, because on Windows npm is npm.cmd and Node refuses to start that without a shell.
// These commands repeat the package.json scripts (typecheck, test, test:slow, verify:preserved, check:boundaries);
// change both places together. The self-test compares them.
//
// Exit codes: 0 every step passed; 1 at least one step failed; 2 the runner could not run (bad arguments, unreadable
// or malformed steps file, empty list, duplicate names, unreadable bin entry). On exit 2 nothing is run.
// The seconds in the summary are for the reader only.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class UsageError extends Error {}

// Synchronous writes keep our lines in order with the output of children that share the same stdout.
// A child Node process can leave a shared pipe non-blocking, so a write may be partial or fail with EAGAIN:
// write until the whole buffer is out and retry EAGAIN a bounded number of times, then give up with the error.
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function writeAll(fd, text) {
  const buf = Buffer.from(`${text}\n`);
  let done = 0;
  let retries = 0;
  while (done < buf.length) {
    let written;
    try {
      written = writeSync(fd, buf, done);
    } catch (e) {
      if (e.code !== 'EAGAIN' || ++retries > 200) throw e;
      pause(5);
      continue;
    }
    // A write that takes nothing is a stall like EAGAIN, and is bounded the same way.
    if (written === 0) {
      if (++retries > 200) throw new Error(`could not write to file descriptor ${fd}: no progress after 200 attempts`);
      pause(5);
      continue;
    }
    done += written;
    retries = 0;
  }
}
const out = (text) => writeAll(1, text);
const err = (text) => writeAll(2, text);

/** The path of a package's bin entry, read from its package.json. */
function binPath(pkg, bin) {
  const file = path.join(repoRoot, 'node_modules', pkg, 'package.json');
  let rel;
  try {
    rel = JSON.parse(readFileSync(file, 'utf8')).bin?.[bin];
  } catch (e) {
    throw new UsageError(`cannot read ${file}: ${e.message}`);
  }
  if (typeof rel !== 'string' || rel === '') throw new UsageError(`${file} has no bin.${bin} entry`);
  return path.join(repoRoot, 'node_modules', pkg, rel);
}

function builtInSteps(full) {
  const tests = full
    ? { name: 'tests (full tier)', command: [process.execPath, binPath('vitest', 'vitest'), 'run', '--config', 'vitest.slow.config.ts'] }
    : { name: 'tests (smoke tier)', command: [process.execPath, binPath('vitest', 'vitest'), 'run'] };
  return [
    { name: 'typecheck', command: [process.execPath, binPath('typescript', 'tsc'), '-p', 'tsconfig.json'] },
    tests,
    { name: 'verify-preserved', command: [process.execPath, 'scripts/verify-preserved.mjs'] },
    { name: 'check-boundaries', command: [process.execPath, 'scripts/check-boundaries.mjs'] },
  ];
}

function readStepsFile(file) {
  let steps;
  try {
    steps = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new UsageError(`cannot read steps file ${file}: ${e.message}`);
  }
  if (!Array.isArray(steps)) throw new UsageError(`${file}: expected a JSON array of steps`);
  if (steps.length === 0) throw new UsageError(`${file}: the step list is empty`);
  const names = new Set();
  steps.forEach((s, i) => {
    const where = `${file}: step ${i + 1}`;
    if (typeof s !== 'object' || s === null || Array.isArray(s)) throw new UsageError(`${where} is not an object`);
    if (typeof s.name !== 'string' || s.name === '') throw new UsageError(`${where} needs a non-empty "name"`);
    if (!Array.isArray(s.command) || s.command.length === 0 || s.command.some((c) => typeof c !== 'string')) {
      throw new UsageError(`${where} (${s.name}) needs "command" as a non-empty array of strings`);
    }
    if (s.command[0] === '') throw new UsageError(`${where} (${s.name}) has an empty executable`);
    if (s.command.some((c) => c.includes('\0'))) throw new UsageError(`${where} (${s.name}) has a NUL character in its command`);
    if (names.has(s.name)) throw new UsageError(`${where}: duplicate step name ${JSON.stringify(s.name)}`);
    names.add(s.name);
  });
  return steps.map((s) => ({ name: s.name, command: s.command }));
}

function parseArgs(argv) {
  const opts = { full: false, list: false, stepsFile: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--full') opts.full = true;
    else if (arg === '--list') opts.list = true;
    else if (arg === '--steps') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new UsageError('--steps needs a file argument');
      opts.stepsFile = value;
    } else throw new UsageError(`unknown option ${JSON.stringify(arg)}`);
  }
  if (opts.stepsFile !== undefined && opts.full) throw new UsageError('--steps and --full cannot be combined');
  return opts;
}

/** Runs one step and describes how it ended. */
function runStep(step) {
  const started = process.hrtime.bigint();
  let r;
  try {
    r = spawnSync(step.command[0], step.command.slice(1), { cwd: repoRoot, stdio: 'inherit', shell: false });
  } catch (e) {
    // spawnSync throws for arguments Node rejects; record it as this step's failure so the other steps still run.
    r = { error: e };
  }
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  let result;
  if (r.error) result = `FAILED (could not start: ${r.error.code ?? r.error.message})`;
  else if (r.signal) result = `FAILED (signal ${r.signal})`;
  else if (r.status !== 0) result = `FAILED (exit ${r.status})`;
  else result = 'ok';
  return { name: step.name, result, ok: result === 'ok', seconds };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const steps = opts.stepsFile === undefined ? builtInSteps(opts.full) : readStepsFile(opts.stepsFile);
  if (opts.list) {
    out(JSON.stringify(steps, null, 2));
    return 0;
  }

  const outcomes = [];
  steps.forEach((step, i) => {
    out(`repro: step ${i + 1} of ${steps.length}: ${step.name}`);
    out(`repro: ${step.command.join(' ')}`);
    outcomes.push(runStep(step));
  });

  const nameWidth = Math.max('step'.length, ...outcomes.map((o) => o.name.length));
  const resultWidth = Math.max('result'.length, ...outcomes.map((o) => o.result.length));
  out('repro: summary');
  out(`  ${'step'.padEnd(nameWidth)}  ${'result'.padEnd(resultWidth)}  ${'seconds'.padStart(7)}`);
  for (const o of outcomes) {
    out(`  ${o.name.padEnd(nameWidth)}  ${o.result.padEnd(resultWidth)}  ${o.seconds.toFixed(1).padStart(7)}`);
  }
  const failed = outcomes.filter((o) => !o.ok);
  if (failed.length === 0) {
    out(`repro: OK, ${outcomes.length} steps passed`);
    return 0;
  }
  out(`repro: FAILED, ${failed.length} of ${outcomes.length} steps failed: ${failed.map((o) => o.name).join(', ')}`);
  return 1;
}

try {
  process.exitCode = main();
} catch (e) {
  if (!(e instanceof UsageError)) throw e;
  err(`repro: ${e.message}`);
  process.exitCode = 2;
}
