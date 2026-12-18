// Inspect command, command-line entry (spec 6.13).
//
// Usage: node --import tsx bench/suites/inspect/run.ts --games <games.jsonl> --game <n> --side <p1|p2> --decision <d> [--out <file>]
//   (or: npm run inspect -- [options])
//
// Plays game <n> of the file again (<n> counts the file's lines from 0) and writes one JSON document: what the agent on
// <side> was handed at its <d>-th decision (counted from 1) and what it decided from. The agent is made from the
// record's own settings and the set table its datasets name. The document goes to --out, or to standard output, only
// after the game played again has been checked against the record (events, result and log hash).
// A relative --games or --out is resolved against INIT_CWD when it is set, else the current directory.
// Exit codes: 0 the document was written (an existing --out is refused, exit 2, before anything is played); 1 it could not be made (the record names an agent, a version or a table the
// command does not have, the game played again differs from the record, the side made fewer than <d> decisions, the
// file could not be read) and nothing was written; 2 bad arguments.
//
// This is never part of `npm test`.
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect as show } from 'node:util';
import type { SideId } from '@battlelens/core';
import { RecordShapeError, parseRecordLine } from '../shared/record-shape.js';
import { loadSetTable } from '../sets/build.js';
import { InspectError, inspect } from './inspect.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const USAGE = 'usage: run.ts --games <games.jsonl> --game <n> --side <p1|p2> --decision <d> [--out <file>]';

function usageError(text: string): never {
  process.stderr.write(`inspect: ${text}\n${USAGE}\n`);
  process.exit(2);
}

function parseCount(name: string, text: string, min: number): number {
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < min) usageError(`${name} must be a whole number from ${min}, got '${text}'`);
  return n;
}

const args = process.argv.slice(2);
const base = process.env['INIT_CWD'] ?? process.cwd();
let gamesPath: string | undefined;
let game: number | undefined;
let side: SideId | undefined;
let decision: number | undefined;
let out: string | undefined;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--games' || arg === '--game' || arg === '--side' || arg === '--decision' || arg === '--out') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--games') gamesPath = resolve(base, value);
    else if (arg === '--game') game = parseCount('--game', value, 0);
    else if (arg === '--decision') decision = parseCount('--decision', value, 1);
    else if (arg === '--out') out = resolve(base, value);
    else {
      if (value !== 'p1' && value !== 'p2') usageError(`--side must be p1 or p2, got '${value}'`);
      side = value;
    }
  } else {
    usageError(`unknown option '${arg}'`);
  }
}
if (gamesPath === undefined) usageError('--games is required');
if (game === undefined) usageError('--game is required');
if (side === undefined) usageError('--side is required');
if (decision === undefined) usageError('--decision is required');
if (out !== undefined && existsSync(out)) usageError(`--out ${out} already exists`);

try {
  // Each game keeps its number in the file (from 1), so a line that fails the shape check is named by it.
  const lines = readFileSync(gamesPath, 'utf8')
    .split('\n')
    .map((text, index) => ({ text, number: index + 1 }))
    .filter((line) => line.text !== '');
  const line = lines[game];
  if (line === undefined) throw new InspectError(`the file has ${lines.length} games; there is no game ${game}`);
  const record = parseRecordLine(line.text, line.number);
  const table = loadSetTable(repoRoot);
  const document = inspect({ record, side, decision, tables: (id) => (id === table.id ? table : undefined) });
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (out === undefined) process.stdout.write(text);
  else {
    // 'wx' fails if --out appeared during the replay, so a file made meanwhile is never replaced.
    let fd: number;
    try {
      fd = openSync(out, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') usageError(`--out ${out} already exists`);
      throw error; // the file was not created here, so nothing is removed
    }
    let written = false;
    try {
      writeFileSync(fd, text);
      written = true;
    } finally {
      closeSync(fd);
      // Only a file this process created is removed, and only when the document did not reach it whole.
      if (!written) rmSync(out, { force: true });
    }
  }
  process.exitCode = 0;
} catch (error) {
  const cause = (error as Error).cause;
  const caused = cause === undefined ? '' : `\ncaused by: ${show(cause)}`;
  const text = error instanceof InspectError || error instanceof RecordShapeError ? error.message : `${(error as Error).stack ?? String(error)}${caused}`;
  process.stderr.write(`inspect: ${text}\n`);
  process.exitCode = 1;
}
