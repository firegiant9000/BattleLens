// Set table, command-line entry.
//
// Usage: node --import tsx bench/suites/sets/run.ts [--teams <n>] [--out <file>] [--replace]
//   (or: npm run bench:sets -- [options])
//
// Builds the set table of gen9randombattle from <n> generated teams (default SUITE_TABLE.teams) starting at
// SUITE_TABLE.firstSeed, and writes it, one species per line, to <file> (default SUITE_TABLE.path; relative
// paths are resolved against the repository root). A file whose content differs is not overwritten unless
// --replace is given. Prints the id, the number of species and sets, and the file's size.
// Exit codes: 0 written (or already identical); 1 refused or could not run; 2 bad arguments.
//
// This is never part of `npm test`.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toFormatId } from '@battlelens/core';
import { SUITE_TABLE, buildSetTable, formatSetTable, installedSimulator } from './build.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const USAGE = 'usage: run.ts [--teams <n>] [--out <file>] [--replace]';

function usageError(text: string): never {
  process.stderr.write(`sets: ${text}\n${USAGE}\n`);
  process.exit(2);
}

let teams: number = SUITE_TABLE.teams;
let out: string = SUITE_TABLE.path;
let replace = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i] as string;
  if (arg === '--replace') {
    replace = true;
  } else if (arg === '--teams' || arg === '--out') {
    const value = args[i + 1];
    if (value === undefined) usageError(`${arg} needs a value`);
    i++;
    if (arg === '--out') out = value;
    else {
      const n = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1) usageError(`--teams must be a positive integer, got '${value}'`);
      teams = n;
    }
  } else {
    usageError(`unknown option '${arg}'`);
  }
}

try {
  const started = Date.now();
  const table = buildSetTable({
    format: toFormatId('gen9randombattle'),
    teams,
    firstSeed: SUITE_TABLE.firstSeed,
    simulator: installedSimulator(repoRoot),
  });
  const text = formatSetTable(table);
  const file = resolve(process.env['INIT_CWD'] ?? repoRoot, out);
  if (existsSync(file) && readFileSync(file, 'utf8') !== text && !replace) {
    throw new Error(`refusing to overwrite ${file}, whose content differs; pass --replace`);
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
  const names = Object.keys(table.species);
  const sets = names.reduce((n, name) => n + (table.species[name]?.length ?? 0), 0);
  process.stdout.write(`id: ${table.id}\nspecies: ${names.length}\nsets: ${sets}\nteams: ${teams}\n`);
  process.stdout.write(`size: ${statSync(file).size} bytes\nfile: ${file}\nbuilt in ${Math.round((Date.now() - started) / 1000)} s\n`);
  process.exitCode = 0;
} catch (error) {
  const text = (error as Error).message;
  process.stderr.write(`sets: ${text.startsWith('refusing') ? text : ((error as Error).stack ?? text)}\n`);
  process.exitCode = 1;
}
