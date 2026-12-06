// Baseline suite, command-line entry.
//
// Usage: node --import tsx bench/suites/baseline/run.ts [--pairs <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>]
//   (or: npm run bench:baseline -- [options])
//
// Plays three paired matches in gen9randombattle over the same pairs (default 200): movesFirst vs random,
// oracleMaxDamage vs movesFirst, oracleMaxDamage vs random. Writes <results-dir>/player/<UTC stamp>-baseline/
// and <results-dir>/oracle/<UTC stamp>-baseline/, each with manifest.json, games.jsonl and summary.json.
// The results directory defaults to <repository>/bench/results; a relative --results-dir is resolved against
// INIT_CWD when it is set, else the current directory. npm sets INIT_CWD to the directory it was started
// from, and any process started under npm inherits it, so plain node run from an npm script uses it too.
// --stamp sets the UTC time used for the folder names instead of now.
// --salt sets the 32 lowercase hex characters (128 bits) that key the agents' seeds. Without it a random salt
// is drawn for the run. Either way it is written to manifest.json as "salt"; pass it again to reproduce a
// run. Keep it away from agents: with the salt and a battle seed anyone can compute an agent's seed, but an
// agent, which does not have it, cannot compute the battle or team seed from its own seed.
// Exit codes: 0 the matches ran and the folders were written; 1 it could not run (refused before anything
// is played: an existing result folder or a results root that cannot be created) or could not write after
// play (the message names the folders written and holds the result lines); 2 bad arguments (nothing is
// created; usageError keeps process.exit because nothing has been written to stdout by then).
//
// This is never part of `npm test`.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { isSalt } from '@battlelens/arena';
import { DEFAULT_PAIRS, runBaseline } from './suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function usageError(text: string): never {
  process.stderr.write(
    `baseline: ${text}\nusage: run.ts [--pairs <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>]\n`,
  );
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

function parsePairs(text: string): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < 1) {
    usageError(`--pairs must be a positive integer, got '${text}'`);
  }
  return n;
}

function parseSalt(text: string): string {
  if (!isSalt(text)) usageError(`--salt must be 32 lowercase hex characters, got '${text}'`);
  return text;
}

const args = process.argv.slice(2);
let resultsRoot = join(repoRoot, 'bench', 'results');
let at = new Date();
let pairs = DEFAULT_PAIRS;
let salt: string | undefined;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--results-dir' || arg === '--stamp' || arg === '--pairs' || arg === '--salt') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--results-dir') resultsRoot = resolve(process.env['INIT_CWD'] ?? process.cwd(), value);
    else if (arg === '--stamp') at = parseStamp(value);
    else if (arg === '--salt') salt = parseSalt(value);
    else pairs = parsePairs(value);
  } else {
    usageError(`unknown option '${arg}'`);
  }
}

try {
  const outcome = runBaseline({
    repoRoot,
    resultsRoot,
    at,
    pairs,
    ...(salt === undefined ? {} : { salt }),
    command: ['node', '--import', 'tsx', 'bench/suites/baseline/run.ts', ...args],
  });
  for (const line of outcome.lines) process.stdout.write(`${line}\n`);
  for (const [label, folder] of Object.entries(outcome.folders)) process.stdout.write(`results (${label}): ${folder}\n`);
  process.exitCode = 0;
} catch (error) {
  const text = (error as Error).message;
  const plain = text.startsWith('refusing') || text.startsWith('could not write');
  // The stack, then any `cause`, so a MatchError still points into the agent's code. Not inspect(error):
  // that would also dump a MatchError's records.
  const cause = (error as Error).cause;
  const caused = cause === undefined ? '' : `\ncaused by: ${inspect(cause)}`;
  process.stderr.write(`baseline: ${plain ? text : `${(error as Error).stack ?? text}${caused}`}\n`);
  process.exitCode = 1;
}
