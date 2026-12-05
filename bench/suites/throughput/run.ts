// Throughput benchmark, command-line entry.
//
// Usage: node --import tsx bench/suites/throughput/run.ts [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>]
//   (or: npm run bench:throughput -- [options])
//
// Measures, for gen9ou and gen9randombattle: snapshot and restore cost, one-turn evaluations per second,
// random playouts per second in this process; and, for gen9randombattle, playouts per second across 1 and
// 2 worker processes.
// Writes <results-dir>/<UTC stamp>-throughput/ with manifest.json, raw.json and output.txt. The results
// directory defaults to <repository>/bench/results; a relative --results-dir is resolved against INIT_CWD
// when it is set, else the current directory. npm sets INIT_CWD to the directory it was started from, and
// any process started under npm inherits it, so plain node run from an npm script uses it too.
// --stamp sets the UTC time used for the folder name
// instead of now, to label a run or to test the refusal to reuse a folder.
// Exit codes: 0 measured and written with no errors; 1 the result folder already exists (nothing is
// measured) or the run had errors (the files are still written); 2 bad arguments (nothing is created).
//
// This is never part of `npm test`. No test compares a time.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runThroughput, SIZES } from './suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function usageError(text: string): never {
  process.stderr.write(`throughput: ${text}\nusage: run.ts [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>]\n`);
  process.exit(2);
}

function parseStamp(stamp: string): Date {
  if (!/^\d{8}T\d{6}Z$/.test(stamp)) usageError(`--stamp must look like 20260102T030405Z, got '${stamp}'`);
  const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
  const date = new Date(iso);
  // Date.parse accepts only real dates for this format, but a rollover would still change the text.
  if (Number.isNaN(date.getTime()) || date.toISOString().replace(/\.000Z$/, 'Z') !== iso) {
    usageError(`--stamp is not a real date: '${stamp}'`);
  }
  return date;
}

const args = process.argv.slice(2);
let resultsRoot = join(repoRoot, 'bench', 'results');
let at = new Date();
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--results-dir' || arg === '--stamp') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--results-dir') resultsRoot = resolve(process.env['INIT_CWD'] ?? process.cwd(), value);
    else at = parseStamp(value);
  } else {
    usageError(`unknown option '${arg}'`);
  }
}

let outcome;
try {
  outcome = await runThroughput({
    repoRoot,
    resultsRoot,
    at,
    sizes: SIZES,
    command: ['node', '--import', 'tsx', 'bench/suites/throughput/run.ts', ...args],
  });
} catch (error) {
  const text = (error as Error).message;
  process.stderr.write(`throughput: ${text.startsWith('refusing') ? text : (error as Error).stack ?? text}\n`);
  process.exit(1);
}

for (const line of outcome.lines) process.stdout.write(`${line}\n`);
process.stdout.write(`results: ${outcome.folder}\n`);
process.exit(outcome.errors.length === 0 ? 0 : 1);
