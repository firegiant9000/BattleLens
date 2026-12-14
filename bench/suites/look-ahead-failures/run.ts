// Look-ahead failure measurement, command-line entry.
//
// Usage: node --import tsx bench/suites/look-ahead-failures/run.ts --k <n> [--games <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>]
//   (or: npm run bench:look-ahead-failures -- [options])
//
// Plays <games> games (default 300) of the measurement seed range in gen9randombattle: game k is game 0 of pair k,
// belief-max-damage against belief-max-damage, where the p1 agent also builds a payoff table from <k> samples of its
// beliefs at each ordinary move decision (the table is discarded; the answer is belief-max-damage's). A throw from
// the payoff table is counted by reason and message, and the game goes on. Prints the decisions, the failures and the
// milliseconds per decision. Writes <results-dir>/player/<UTC stamp>-look-ahead-failures/ with manifest.json,
// games.jsonl and summary.json. The results directory defaults to <repository>/bench/results; a relative
// --results-dir is resolved against INIT_CWD when it is set, else the current directory.
// Exit codes: 0 the games were played and the folder written (failures and compromised games are printed, not exit
// codes); 1 it could not run or could not write; 2 bad arguments (--k is required).
//
// This is never part of `npm test`.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { isSalt } from '@battlelens/arena';
import { MAX_PAIRS } from '../shared/seeds.js';
import { loadSetTable } from '../sets/build.js';
import { DEFAULT_GAMES, runFailures } from './suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const USAGE = 'usage: run.ts --k <n> [--games <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>]';

function usageError(text: string): never {
  process.stderr.write(`look-ahead-failures: ${text}\n${USAGE}\n`);
  process.exit(2);
}

function parseStamp(stamp: string): Date {
  if (!/^\d{8}T\d{6}Z$/.test(stamp)) usageError(`--stamp must look like 20260102T030405Z, got '${stamp}'`);
  const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.toISOString().replace(/\.000Z$/, 'Z') !== iso) {
    usageError(`--stamp is not a real date: '${stamp}'`);
  }
  return date;
}

function parseCount(name: string, text: string, max: number): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < 1 || n > max) {
    usageError(`${name} must be an integer from 1 to ${max}, got '${text}'`);
  }
  return n;
}

const args = process.argv.slice(2);
let resultsRoot = join(repoRoot, 'bench', 'results');
let at = new Date();
let games = DEFAULT_GAMES;
let k: number | undefined;
let salt: string | undefined;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--results-dir' || arg === '--stamp' || arg === '--games' || arg === '--k' || arg === '--salt') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--results-dir') resultsRoot = resolve(process.env['INIT_CWD'] ?? process.cwd(), value);
    else if (arg === '--stamp') at = parseStamp(value);
    else if (arg === '--games') games = parseCount('--games', value, MAX_PAIRS);
    else if (arg === '--k') k = parseCount('--k', value, 1000);
    else {
      if (!isSalt(value)) usageError(`--salt must be 32 lowercase hex characters, got '${value}'`);
      salt = value;
    }
  } else {
    usageError(`unknown option '${arg}'`);
  }
}
if (k === undefined) usageError('--k is required');

try {
  const started = Date.now();
  const outcome = runFailures({
    repoRoot,
    resultsRoot,
    at,
    games,
    k,
    table: loadSetTable(repoRoot),
    ...(salt === undefined ? {} : { salt }),
    command: ['node', '--import', 'tsx', 'bench/suites/look-ahead-failures/run.ts', ...args],
  });
  for (const line of outcome.lines) process.stdout.write(`${line}\n`);
  process.stdout.write(`results (player): ${outcome.folder}\n`);
  process.stdout.write(`took ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
  process.exitCode = 0;
} catch (error) {
  const text = (error as Error).message;
  const cause = (error as Error).cause;
  const caused = cause === undefined ? '' : `\ncaused by: ${inspect(cause)}`;
  process.stderr.write(`look-ahead-failures: ${text.startsWith('refusing') ? text : `${(error as Error).stack ?? text}${caused}`}\n`);
  process.exitCode = 1;
}
