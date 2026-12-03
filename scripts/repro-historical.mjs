// Re-runs five preserved round-2 scripts and compares what they print with the output captured in round 2.
// It shows that those scripts still give the same results on the packages pinned in this repository.
//
//   node scripts/repro-historical.mjs                      run the five scripts
//   node scripts/repro-historical.mjs --list               print the scripts and their captures as JSON, run nothing
//   node scripts/repro-historical.mjs --only <script>      run one of them, for example exp/a_formats.js
//   node scripts/repro-historical.mjs --concurrency <n>    scripts running at the same time (default 2)
//   node scripts/repro-historical.mjs --source <folder>    a folder to use in place of experiments/round2
//                                                          (the test of this script uses it)
//
// What happens, in order:
//   1. The versions installed in node_modules are compared with the "dependencies" of the source folder's
//      package.json. Any difference is a failure, and no script is run.
//   2. The source folder is copied to a new temporary folder. The scripts run in the copy, never in place: some of
//      them write files next to themselves, and nothing may be written inside experiments/. Node is then asked,
//      from the copy, where each pinned package resolves to; anything but the repository's node_modules is a
//      failure, and no script is run.
//   3. Each script is started with this Node binary, without a shell, with NODE_PATH pointing at the repository's
//      node_modules (the scripts are CommonJS and call require; the copy has no node_modules of its own). Its stdout
//      and stderr go to one file, in the order written, as round 2's run_all.sh captured them (`> out 2>&1`).
//   4. The fresh output and the capture are normalised in the same way (scripts/historical-normalize.mjs) and
//      compared line by line. A script fails when it does not exit 0 or when one character differs.
//
// Exit codes: 0 every script matched; 1 a script failed or differed, an installed version differs from its pin, or
// a package would be loaded from somewhere else; 2 the command could not run (bad arguments, no node_modules,
// unreadable source folder, unreadable or empty capture, or an error of the command itself).
// The seconds printed are for the reader only.
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from './historical-normalize.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModules = path.join(repoRoot, 'node_modules');
const defaultSource = path.join(repoRoot, 'experiments', 'round2');

const STEPS = [
  { script: 'exp/a_formats.js', capture: 'out_a.txt' },
  { script: 'exp/b_state.js', capture: 'out_b.txt' },
  { script: 'exp/b6_follow.js', capture: 'out_b6.txt' },
  { script: 'exp/g_differential.js', capture: 'out_g1.txt' },
  { script: 'exp/h_observable.js', capture: 'out_h.txt' },
];

// The packages the round-2 scripts load. Each must be pinned by the source folder and installed at that version.
const PINNED = ['pokemon-showdown', '@smogon/calc', '@pkmn/client', '@pkmn/protocol', '@pkmn/data', '@pkmn/dex'];

// A script still running after this long is ended and counts as failed. The five take under a minute each.
const SCRIPT_LIMIT_MS = 20 * 60_000;

class UsageError extends Error {}

const say = (text) => console.log(text);

function parseArgs(argv) {
  const opts = { list: false, only: undefined, concurrency: 2, source: defaultSource };
  const value = (i, name) => {
    const v = argv[i];
    if (v === undefined || v.startsWith('--')) throw new UsageError(`${name} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') opts.list = true;
    else if (arg === '--only') {
      if (opts.only !== undefined) throw new UsageError('--only can be given once');
      opts.only = value(++i, '--only');
    }
    else if (arg === '--source') opts.source = path.resolve(value(++i, '--source'));
    else if (arg === '--concurrency') {
      const text = value(++i, '--concurrency');
      if (!/^[1-9]\d*$/.test(text)) throw new UsageError(`--concurrency needs a whole number of at least 1, got ${JSON.stringify(text)}`);
      opts.concurrency = Number(text);
    } else throw new UsageError(`unknown option ${JSON.stringify(arg)}`);
  }
  return opts;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new UsageError(`cannot read ${file}: ${e.message}`);
  }
}

function isDirectory(dir) {
  return statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** Compares the installed versions with the pins of the source folder. Returns one line per difference. */
function versionProblems(source) {
  const pinFile = path.join(source, 'package.json');
  const pins = readJson(pinFile)?.dependencies;
  const pinned = typeof pins === 'object' && pins !== null && !Array.isArray(pins) ? pins : {};
  const names = [...new Set([...PINNED, ...Object.keys(pinned)])];
  const problems = [];
  for (const name of names) {
    const want = pinned[name];
    if (typeof want !== 'string') {
      problems.push(`${name}: ${pinFile} does not pin it`);
      continue;
    }
    const installed = path.join(nodeModules, ...name.split('/'), 'package.json');
    const got = existsSync(installed) ? readJson(installed)?.version : 'not installed';
    if (got !== want) problems.push(`${name}: round 2 pinned ${want}, installed ${got}`);
  }
  return { problems, names };
}

/** The environment of every child: NODE_PATH leads to the repository's node_modules first. */
function childEnv() {
  const inherited = process.env.NODE_PATH;
  return { ...process.env, NODE_PATH: inherited ? `${nodeModules}${path.delimiter}${inherited}` : nodeModules };
}

/**
 * Asks Node, from where the scripts are in the copy, which file each pinned package resolves to. Node looks in
 * every node_modules folder above the copy before it looks at NODE_PATH, so a node_modules folder somewhere above
 * the temporary directory would be loaded in place of the repository's, at a version nobody checked. Returns one
 * line per package that does not resolve into the repository's node_modules.
 */
function resolutionProblems(copy, names) {
  const code =
    "const req = require('node:module').createRequire(process.argv[1]);" +
    'const found = {};' +
    'for (const name of process.argv.slice(2)) {' +
    '  try { found[name] = { file: req.resolve(name) }; } catch (e) { found[name] = { error: e.message }; }' +
    '}' +
    'console.log(JSON.stringify(found));';
  const from = path.join(copy, 'exp', 'resolution-probe.js');
  const r = spawnSync(process.execPath, ['-e', code, from, ...names], {
    cwd: copy,
    env: childEnv(),
    shell: false,
    encoding: 'utf8',
    timeout: 60_000,
  });
  // A probe that does not answer is an error of this command (exit 2), not a finding about the packages.
  if (r.error || r.status !== 0) {
    throw new Error(`could not ask Node where the packages resolve: ${r.error?.message ?? `exit ${r.status}: ${r.stderr.trim()}`}`);
  }
  const found = JSON.parse(r.stdout);
  const root = realpathSync(nodeModules);
  const problems = [];
  for (const name of names) {
    const entry = found[name];
    if (entry.error !== undefined) {
      problems.push(`${name}: a script in the copy cannot load it: ${entry.error.split('\n')[0]}`);
      continue;
    }
    const inside = path.relative(path.join(root, ...name.split('/')), realpathSync(entry.file));
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
      problems.push(`${name}: a script in the copy would load ${entry.file}, which is not the checked copy under ${root}`);
    }
  }
  return problems;
}

/**
 * Runs one script in the copy. Its stdout and stderr go to one file, which is read back when the child has ended.
 * A script still running after SCRIPT_LIMIT_MS is ended and counts as failed, so a hang cannot stall the command.
 */
function runScript(copy, outputDir, step, index) {
  return new Promise((resolve) => {
    const outputFile = path.join(outputDir, `${index}.txt`);
    const fd = openSync(outputFile, 'w');
    const started = process.hrtime.bigint();
    let settled = false;
    let timedOut = false;
    let timer;
    const finish = (how) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      let output = '';
      let error = how.error;
      try {
        output = readFileSync(outputFile, 'utf8');
      } catch (e) {
        error ??= e;
      }
      resolve({ ...how, error, timedOut, output, seconds });
    };
    let child;
    try {
      child = spawn(process.execPath, [path.join(copy, ...step.script.split('/'))], {
        cwd: copy,
        env: childEnv(),
        shell: false,
        stdio: ['ignore', fd, fd],
      });
    } catch (e) {
      closeSync(fd);
      finish({ error: e });
      return;
    }
    closeSync(fd);
    timer = setTimeout(() => {
      timedOut = true;
      // SIGKILL, because a script could trap the default SIGTERM and never end. On Windows both end the process.
      child.kill('SIGKILL');
    }, SCRIPT_LIMIT_MS);
    child.on('error', (e) => finish({ error: e }));
    child.on('close', (code, signal) => finish({ code, signal }));
  });
}

function compare(captureText, output) {
  const want = normalize(captureText).split('\n');
  const got = normalize(output).split('\n');
  let differ = 0;
  let first;
  for (let i = 0; i < Math.max(want.length, got.length); i++) {
    if (want[i] === got[i]) continue;
    differ++;
    first ??= { line: i + 1, captured: want[i], rerun: got[i] };
  }
  return { lines: want.length, differ, first };
}

function report(step, run, cmp) {
  let ended;
  if (run.timedOut) ended = `ended after the limit of ${SCRIPT_LIMIT_MS / 60_000} minutes`;
  else if (run.error) ended = `could not run: ${run.error.code ?? run.error.message}`;
  else if (run.signal) ended = `signal ${run.signal}`;
  else ended = `exit ${run.code}`;
  const ok = !run.timedOut && !run.error && !run.signal && run.code === 0 && cmp.differ === 0;
  say(
    `  ${ok ? 'PASS' : 'FAIL'}  ${step.script.padEnd(22)}  ${ended}  ${cmp.lines} lines compared with ${step.capture}, ` +
      `${cmp.differ} differ  ${run.seconds.toFixed(1)} s`,
  );
  if (cmp.first) {
    const show = (line) => (line === undefined ? '(no such line)' : JSON.stringify(line));
    say(`        first difference, line ${cmp.first.line} after normalisation`);
    say(`          captured: ${show(cmp.first.captured)}`);
    say(`          re-run:   ${show(cmp.first.rerun)}`);
  }
  if (run.timedOut || run.error || run.signal || run.code !== 0) {
    const tail = run.output.replace(/\r\n/g, '\n').trimEnd().split('\n').slice(-10);
    say(`        the last ${tail.length} line(s) the script printed:`);
    for (const line of tail) say(`          ${line}`);
  }
  return ok;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const steps = opts.only === undefined ? STEPS : STEPS.filter((s) => s.script === opts.only);
  if (steps.length === 0) {
    throw new UsageError(`--only ${JSON.stringify(opts.only)} is not one of: ${STEPS.map((s) => s.script).join(', ')}`);
  }
  if (opts.list) {
    say(JSON.stringify(steps, null, 2));
    return 0;
  }
  if (!isDirectory(nodeModules)) throw new UsageError(`${nodeModules} not found: run npm ci first`);
  if (!isDirectory(opts.source)) throw new UsageError(`source folder ${opts.source} not found`);

  const versions = versionProblems(opts.source);
  if (versions.problems.length > 0) {
    say('repro:historical: FAILED, the installed versions differ from the round-2 pins; no script was run');
    for (const problem of versions.problems) say(`  ${problem}`);
    return 1;
  }
  say(`repro:historical: the installed versions of ${versions.names.length} packages equal the round-2 pins`);

  const captures = steps.map((step) => {
    const file = path.join(opts.source, step.capture);
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (e) {
      throw new UsageError(`cannot read the capture ${file}: ${e.message}`);
    }
    // An empty capture would be matched by a script that prints nothing at all.
    if (normalize(text) === '') throw new UsageError(`the capture ${file} holds no output to compare with`);
    return text;
  });

  const work = mkdtempSync(path.join(tmpdir(), 'battlelens-historical-'));
  const failed = [];
  try {
    const copy = path.join(work, 'round2');
    const outputDir = path.join(work, 'output');
    cpSync(opts.source, copy, { recursive: true });
    mkdirSync(outputDir);

    const unresolved = resolutionProblems(copy, versions.names);
    if (unresolved.length > 0) {
      say('repro:historical: FAILED, the scripts would not load the checked packages; no script was run');
      for (const problem of unresolved) say(`  ${problem}`);
      return 1;
    }

    const concurrency = Math.min(opts.concurrency, steps.length);
    say(`repro:historical: running ${steps.length} script(s) in a temporary copy of ${opts.source}, ${concurrency} at a time`);

    let next = 0;
    const worker = async () => {
      while (next < steps.length) {
        const index = next++;
        const step = steps[index];
        const run = await runScript(copy, outputDir, step, index);
        if (!report(step, run, compare(captures[index], run.output))) failed.push(index);
      }
    };
    // Wait for every worker, also when one has thrown: the folder must not be removed under a running script.
    const ended = await Promise.allSettled(Array.from({ length: concurrency }, worker));
    const thrown = ended.find((e) => e.status === 'rejected');
    if (thrown) throw thrown.reason;
  } finally {
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      // The comparison already has its result; a folder left behind in the temporary directory does not change it.
      console.error(`repro:historical: could not remove the temporary folder ${work}: ${e.message}`);
    }
  }

  if (failed.length === 0) {
    say(`repro:historical: OK, all ${steps.length} script(s) match their captured output`);
    return 0;
  }
  const names = failed.sort((a, b) => a - b).map((i) => steps[i].script);
  say(`repro:historical: FAILED, ${failed.length} of ${steps.length} script(s) failed: ${names.join(', ')}`);
  return 1;
}

try {
  process.exitCode = await main();
} catch (e) {
  // Exit 1 is kept for a result: a script failed or differed. Anything that stopped the command itself is exit 2.
  console.error(`repro:historical: ${e instanceof UsageError ? e.message : `could not run: ${e?.stack ?? e}`}`);
  process.exitCode = 2;
}
