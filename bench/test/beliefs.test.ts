import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { replayGame } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { currentTier, tierSize } from '@battlelens/testkit';
import { loadSetTable } from '../suites/sets/build.js';
import { runBeliefs } from '../suites/beliefs/suite.js';
import type { BeliefCase, BeliefSummary } from '../suites/beliefs/suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AT = new Date('2026-12-07T00:00:00Z');
const SALT = '00112233445566778899aabbccddeeff';
const GAMES = tierSize({ smoke: 8, full: 100 });

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-beliefs-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const table = loadSetTable(repoRoot);
let folder = '';
let cases: BeliefCase[] = [];
let summary: BeliefSummary;

beforeAll(() => {
  const outcome = runBeliefs({ repoRoot, resultsRoot: scratch, at: AT, games: GAMES, table, command: ['test'], salt: SALT });
  ({ folder, cases, summary } = outcome);
// Measured: 100 games take about 9 s here, so 120 s leaves more than ten times the room on a slow runner.
}, 120_000);

describe('belief measurement', () => {
  it('writes its folder under oracle/, and every record replays', { timeout: 120_000 }, () => {
    expect(folder.replaceAll('\\', '/')).toMatch(/\/oracle\/20261207T000000Z-beliefs$/);
    expect(readdirSync(folder).sort()).toEqual(['games.jsonl', 'manifest.json', 'summary.json']);
    const text = readFileSync(join(folder, 'games.jsonl'), 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    const records = text
      .slice(0, -1)
      .split('\n')
      .map((line) => JSON.parse(line) as GameRecord);
    expect(records).toHaveLength(GAMES);
    expect(records.every((r) => r.label === 'oracle')).toBe(true);
    for (const record of records) expect(replayGame(record)).toEqual([]);
    const written = JSON.parse(readFileSync(join(folder, 'summary.json'), 'utf8')) as BeliefSummary;
    expect(written).toEqual(summary);
    expect(written.games).toBe(GAMES);
    expect(written.table).toBe(table.id);
    expect(written.byTurn.map((b) => b.turns)).toEqual(['1-5', '6-15', '16+']);
    expect(written.byTurn.reduce((n, b) => n + b.cases, 0)).toBe(written.overall.cases);
    expect(written.overall.cases).toBe(cases.length);
    expect(cases.length).toBeGreaterThan(0);
  });

  it('wherever the true set has no weight or the belief does not fit, the case has a named cause', () => {
    expect(cases.filter((c) => c.cause === 'other')).toEqual([]);
    expect(cases.every((c) => (c.trueWeight === 0 || !c.fits) === (c.cause !== null))).toBe(true);
  });

  it('no game is compromised: no forme of the sample is missing from the table', () => {
    expect(summary.compromised).toEqual([]);
  });

  it("evidence helps: the mean weight on the true set is above the start's", () => {
    expect(summary.overall.meanTrueWeight).toBeGreaterThan(summary.overall.meanStartWeight);
  });

  it('the true set is in the table in at least 99% of the cases', () => {
    if (currentTier() === 'full') expect(summary.overall.inTable).toBeGreaterThanOrEqual(0.99);
    expect(summary.overall.inTable).toBeGreaterThan(0);
  });

  it('refuses an existing folder', () => {
    expect(existsSync(folder)).toBe(true);
    expect(() => runBeliefs({ repoRoot, resultsRoot: scratch, at: AT, games: 1, table, command: ['test'], salt: SALT })).toThrow(
      /refusing to write into .*it already exists/,
    );
  });
});
