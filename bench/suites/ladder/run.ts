// Ladder suite, command-line entry.
//
// Usage: node --import tsx bench/suites/ladder/run.ts [--seeds tuning|reporting] [--pairs <n>] [--matches <a:b>[,<a:b>...]]
//          [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>] [--k <n>] [--score <name>] [--rule <name>]
// --k, --score and --rule tune both look-ahead agents (defaults: the committed settings); they are refused with
// --seeds reporting, which plays the committed defaults. The settings are written to manifest.json as "lookAhead".
// --salt sets the 32 lowercase hex characters that key the agents' seeds; without it a random salt is drawn.
// Either way it is written to manifest.json as "salt"; pass it again to repeat a run.
//   (or: npm run bench:ladder -- [options])
//
// Plays the matches of the ladder in gen9randombattle over the pairs of one seed range (default tuning; the
// reporting seeds are for the final report only). --pairs sets the number of pairs of every match instead of
// the ladder's own; --matches names a subset as agent:opponent. Writes
// <results-dir>/player/<UTC stamp>-ladder-<seeds>/ and <results-dir>/oracle/<UTC stamp>-ladder-<seeds>/, each
// with manifest.json, games.jsonl and summary.json; a label with no match gets none.
// The results directory defaults to <repository>/bench/results; a relative --results-dir is resolved against
// INIT_CWD when it is set, else the current directory.
// Exit codes: 0 the matches ran and the folders were written (compromised games and a match that is not
// reportable are printed, not failures); 1 it could not run or could not write; 2 bad arguments.
//
// This is never part of `npm test`.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { isSalt } from '@battlelens/arena';
import { LOOK_AHEAD_DEFAULTS, RULES, SCORES } from '@battlelens/payoff';
import { MAX_PAIRS } from '../shared/seeds.js';
import { loadSetTable } from '../sets/build.js';
import { LADDER, ladderExitCode, runLadder } from './suite.js';
import type { LadderSeeds } from './suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const USAGE =
  'usage: run.ts [--seeds tuning|reporting] [--pairs <n>] [--matches <a:b>[,<a:b>...]] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>] [--salt <32 hex>] [--k <n>] [--score <name>] [--rule <name>]';

function usageError(text: string): never {
  process.stderr.write(`ladder: ${text}\n${USAGE}\n`);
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
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < 1 || n > MAX_PAIRS) {
    usageError(`--pairs must be an integer from 1 to ${MAX_PAIRS}, got '${text}'`);
  }
  return n;
}

function parseSeeds(text: string): LadderSeeds {
  if (text !== 'tuning' && text !== 'reporting') usageError(`--seeds must be tuning or reporting, got '${text}'`);
  return text;
}

function parseMatches(text: string): string[] {
  const names = text.split(',');
  for (const name of names) {
    if (!/^[^:,\s]+:[^:,\s]+$/.test(name)) usageError(`--matches takes agent:opponent names separated by commas, got '${name}'`);
    if (!LADDER.some((m) => `${m.agent}:${m.opponent}` === name)) usageError(`--matches: unknown match '${name}'`);
  }
  return names;
}

function parseSalt(text: string): string {
  if (!isSalt(text)) usageError(`--salt must be 32 lowercase hex characters, got '${text}'`);
  return text;
}

function parseK(text: string): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < 1) usageError(`--k must be a whole number from 1, got '${text}'`);
  return n;
}

function parseName(option: string, text: string, known: Readonly<Record<string, unknown>>): string {
  if (!Object.hasOwn(known, text)) usageError(`${option} must be one of ${Object.keys(known).join(', ')}, got '${text}'`);
  return text;
}

const args = process.argv.slice(2);
let resultsRoot = join(repoRoot, 'bench', 'results');
let at = new Date();
let pairs: number | undefined;
let seeds: LadderSeeds = 'tuning';
let matches: string[] | undefined;
let salt: string | undefined;
let k: number | undefined;
let score: string | undefined;
let rule: string | undefined;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--results-dir' || arg === '--stamp' || arg === '--pairs' || arg === '--seeds' || arg === '--matches' || arg === '--salt' || arg === '--k' || arg === '--score' || arg === '--rule') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--results-dir') resultsRoot = resolve(process.env['INIT_CWD'] ?? process.cwd(), value);
    else if (arg === '--stamp') at = parseStamp(value);
    else if (arg === '--seeds') seeds = parseSeeds(value);
    else if (arg === '--matches') matches = parseMatches(value);
    else if (arg === '--salt') salt = parseSalt(value);
    else if (arg === '--k') k = parseK(value);
    else if (arg === '--score') score = parseName(arg, value, SCORES);
    else if (arg === '--rule') rule = parseName(arg, value, RULES);
    else pairs = parsePairs(value);
  } else {
    usageError(`unknown option '${arg}'`);
  }
}

if (seeds === 'reporting' && (k !== undefined || score !== undefined || rule !== undefined)) {
  usageError('--k, --score and --rule are refused with --seeds reporting: a reporting run plays the committed defaults');
}
const settings = { ...LOOK_AHEAD_DEFAULTS, ...(k === undefined ? {} : { k }), ...(score === undefined ? {} : { score }), ...(rule === undefined ? {} : { rule }) };

const total = matches === undefined ? LADDER.length : LADDER.filter((m) => matches.includes(`${m.agent}:${m.opponent}`)).length;
let played = 0;
try {
  const outcome = runLadder({
    repoRoot,
    resultsRoot,
    at,
    seeds,
    table: loadSetTable(repoRoot),
    settings,
    // Progress on standard error: a reporting run takes hours and prints its results only at the end.
    onMatch: (line) => process.stderr.write(`[${++played}/${total}] ${line}\n`),
    ...(pairs === undefined ? {} : { pairs }),
    ...(matches === undefined ? {} : { matches }),
    ...(salt === undefined ? {} : { salt }),
    command: ['node', '--import', 'tsx', 'bench/suites/ladder/run.ts', ...args],
  });
  for (const line of outcome.lines) process.stdout.write(`${line}\n`);
  for (const [label, folder] of Object.entries(outcome.folders)) process.stdout.write(`results (${label}): ${folder}\n`);
  process.exitCode = ladderExitCode(outcome.comparisons);
} catch (error) {
  const text = (error as Error).message;
  const plain = text.startsWith('refusing') || text.startsWith('could not write') || text.startsWith('unknown match');
  // The stack, then any `cause`, so a MatchError still points into the agent's code.
  const cause = (error as Error).cause;
  const caused = cause === undefined ? '' : `\ncaused by: ${inspect(cause)}`;
  process.stderr.write(`ladder: ${plain ? text : `${(error as Error).stack ?? text}${caused}`}\n`);
  process.exitCode = 1;
}
