// Shared by the reasoning-agent tests: the set table of the suite, read from its file (no package reads it itself).
import { readFileSync } from 'node:fs';
import { parseSetTable } from '@battlelens/beliefs';
import type { SetTable } from '@battlelens/beliefs';

let cached: SetTable | undefined;

/** The table of fixtures/sets/gen9randombattle.json, read and parsed once (the file is 1.7 MB). */
export function suiteTable(): SetTable {
  cached ??= parseSetTable(JSON.parse(readFileSync(new URL('../../../fixtures/sets/gen9randombattle.json', import.meta.url), 'utf8')));
  return cached;
}
