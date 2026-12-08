// Belief measurement, command-line entry.
//
// Usage: node --import tsx bench/suites/beliefs/run.ts [--games <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>]
//   (or: npm run bench:beliefs -- [options])
//
// Plays <games> games (default 1000) of the measurement seed range in gen9randombattle: game k is game 0 of
// pair k, an oracle agent (which plays as max-damage and, at every decision, compares the beliefs about the
// opposing team with the sets truth says they were created with) against max-damage. Loads the committed set
// table. Writes <results-dir>/oracle/<UTC stamp>-beliefs/ with manifest.json, games.jsonl and summary.json.
// The results directory defaults to <repository>/bench/results; a relative --results-dir is resolved against
// INIT_CWD when it is set, else the current directory. --salt is as for the other suites.
// Exit codes: 0 the games were played and the folder written (compromised games are printed, not failures);
// 1 it could not run or could not write; 2 bad arguments.
//
// This is never part of `npm test`.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { isSalt } from '@battlelens/arena';
import { MAX_PAIRS } from '../shared/seeds.js';
import { loadSetTable } from '../sets/build.js';
import { DEFAULT_GAMES, runBeliefs } from './suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const USAGE = 'usage: run.ts [--games <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>]';

function usageError(text: string): never {
  process.stderr.write(`beliefs: ${text}\n${USAGE}\n`);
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

function parseGames(text: string): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < 1 || n > MAX_PAIRS) {
    usageError(`--games must be an integer from 1 to ${MAX_PAIRS}, got '${text}'`);
  }
  return n;
}

const args = process.argv.slice(2);
let resultsRoot = join(repoRoot, 'bench', 'results');
let at = new Date();
let games = DEFAULT_GAMES;
let salt: string | undefined;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--results-dir' || arg === '--stamp' || arg === '--games' || arg === '--salt') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--results-dir') resultsRoot = resolve(process.env['INIT_CWD'] ?? process.cwd(), value);
    else if (arg === '--stamp') at = parseStamp(value);
    else if (arg === '--games') games = parseGames(value);
    else {
      if (!isSalt(value)) usageError(`--salt must be 32 lowercase hex characters, got '${value}'`);
      salt = value;
    }
  } else {
    usageError(`unknown option '${arg}'`);
  }
}

try {
  const started = Date.now();
  const outcome = runBeliefs({
    repoRoot,
    resultsRoot,
    at,
    games,
    table: loadSetTable(repoRoot),
    ...(salt === undefined ? {} : { salt }),
    command: ['node', '--import', 'tsx', 'bench/suites/beliefs/run.ts', ...args],
  });
  for (const line of outcome.lines) process.stdout.write(`${line}\n`);
  process.stdout.write(`results (oracle): ${outcome.folder}\n`);
  process.stdout.write(`took ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
  process.exitCode = 0;
} catch (error) {
  const text = (error as Error).message;
  const cause = (error as Error).cause;
  const caused = cause === undefined ? '' : `\ncaused by: ${inspect(cause)}`;
  process.stderr.write(`beliefs: ${text.startsWith('refusing') ? text : `${(error as Error).stack ?? text}${caused}`}\n`);
  process.exitCode = 1;
}
