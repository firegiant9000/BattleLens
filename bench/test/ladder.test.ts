import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { movesFirst } from '@battlelens/agents';
import { oracleMaxDamage } from '@battlelens/oracle-agents';
import { playMatch, provenanceOf, replayGame } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { AdapterError, buildResultManifest } from '@battlelens/core';
import type { PlayerAgent } from '@battlelens/core';
import { seed4 } from '@battlelens/testkit';
import { pairsFor } from '../suites/shared/seeds.js';
import { loadSetTable } from '../suites/sets/build.js';
import { resultFolderName } from '../suites/throughput/results.js';
import { FORMAT, LADDER, ladderAgents, runLadder, writeLadderFolder } from '../suites/ladder/suite.js';
import type { LadderMatch, MatchSummary } from '../suites/ladder/suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runPath = join(repoRoot, 'bench', 'suites', 'ladder', 'run.ts');
const AT = new Date('2026-12-06T00:00:00Z');
const SALT = '00112233445566778899aabbccddeeff';
const TABLE = loadSetTable(repoRoot);

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-ladder-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function lines(path: string): GameRecord[] {
  const text = readFileSync(path, 'utf8');
  expect(text.endsWith('\n')).toBe(true);
  return text
    .slice(0, -1)
    .split('\n')
    .map((line) => JSON.parse(line) as GameRecord);
}

/**
 * Plays as moves-first, except that it throws at its first decision in the games whose position among its
 * starts (2 * pair + game, as it plays every game of the match) is in `failing`.
 */
function faulty(failing: readonly number[], error: (n: number) => Error = () => new Error('faulty agent')): PlayerAgent {
  let starts = -1;
  return {
    kind: 'player',
    info: { id: 'faulty', version: '1', settings: {}, datasets: [] },
    start(game) {
      starts += 1;
      const n = starts;
      const decide = movesFirst.start(game);
      return (obs) => {
        if (failing.includes(n)) throw error(n);
        return decide(obs);
      };
    },
  };
}

function ladderOf(agent: PlayerAgent, pairs: number): { ladder: LadderMatch[]; agents: Record<string, PlayerAgent | typeof movesFirst> } {
  return {
    ladder: [{ agent: 'faulty', opponent: 'moves-first', pairs }],
    agents: { faulty: agent, 'moves-first': movesFirst },
  };
}

describe('ladder suite', () => {
  it('holds the five matches of spec 6.12 in its order, 1,000 pairs each', () => {
    expect(LADDER).toEqual([
      { agent: 'max-damage', opponent: 'moves-first', pairs: 1000 },
      { agent: 'max-damage', opponent: 'oracle-max-damage', pairs: 1000 },
      { agent: 'belief-max-damage', opponent: 'max-damage', pairs: 1000 },
      { agent: 'belief-max-damage', opponent: 'moves-first', pairs: 1000 },
      { agent: 'belief-max-damage', opponent: 'oracle-max-damage', pairs: 1000 },
    ]);
  });

  it('writes the id of the set table to the manifest', { timeout: 120_000 }, () => {
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'table-id'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      pairs: 1,
      matches: ['belief-max-damage:moves-first'],
      table: TABLE,
      salt: SALT,
    });
    const manifest = JSON.parse(readFileSync(join(result.folders.player as string, 'manifest.json'), 'utf8')) as { table: string };
    expect(manifest.table).toBe(TABLE.id);
  });

  it('writes a player folder and an oracle folder named for the seeds, three files each', { timeout: 600_000 }, () => {
    const root = join(scratch, 'both');
    const result = runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'tuning', pairs: 2, table: TABLE });
    const player = result.folders.player as string;
    const oracle = result.folders.oracle as string;
    expect(player.replaceAll('\\', '/')).toMatch(/\/player\/20261206T000000Z-ladder-tuning$/);
    expect(oracle.replaceAll('\\', '/')).toMatch(/\/oracle\/20261206T000000Z-ladder-tuning$/);
    for (const folder of [player, oracle]) {
      expect(readdirSync(folder).sort()).toEqual(['games.jsonl', 'manifest.json', 'summary.json']);
    }
    const playerRecords = lines(join(player, 'games.jsonl'));
    const oracleRecords = lines(join(oracle, 'games.jsonl'));
    expect(playerRecords).toHaveLength(12);
    expect(oracleRecords).toHaveLength(8);
    expect(playerRecords.every((r) => r.label === 'player')).toBe(true);
    expect(oracleRecords.every((r) => r.label === 'oracle')).toBe(true);
    for (const record of [...playerRecords, ...oracleRecords]) expect(replayGame(record)).toEqual([]);
    const playerSummary = JSON.parse(readFileSync(join(player, 'summary.json'), 'utf8')) as { seeds: string; matches: MatchSummary[] };
    const oracleSummary = JSON.parse(readFileSync(join(oracle, 'summary.json'), 'utf8')) as { seeds: string; matches: MatchSummary[] };
    expect(playerSummary.seeds).toBe('tuning');
    expect(oracleSummary.seeds).toBe('tuning');
    expect(playerSummary.matches.map((m) => `${m.agent}:${m.opponent}`)).toEqual([
      'max-damage:moves-first',
      'belief-max-damage:max-damage',
      'belief-max-damage:moves-first',
    ]);
    expect(oracleSummary.matches.map((m) => `${m.agent}:${m.opponent}`)).toEqual([
      'max-damage:oracle-max-damage',
      'belief-max-damage:oracle-max-damage',
    ]);
    for (const m of [...playerSummary.matches, ...oracleSummary.matches]) expect(m.pairs.played).toBe(2);
    expect(result.lines).toHaveLength(LADDER.length);
  });

  it('refuses an existing folder and plays nothing', () => {
    let started = 0;
    const spy: PlayerAgent = {
      kind: 'player',
      info: { id: 'spy', version: '1', settings: {}, datasets: [] },
      start() {
        started += 1;
        throw new Error('the spy must never start');
      },
    };
    const { ladder, agents } = ladderOf(spy, 1);
    const root = join(scratch, 'existing');
    const folder = join(root, 'player', resultFolderName(AT, 'ladder-tuning'));
    mkdirSync(folder, { recursive: true });
    expect(() =>
      runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'tuning', ladder, agents: { ...agents, faulty: spy }, table: TABLE }),
    ).toThrow(/refusing to write into/);
    expect(started).toBe(0);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('--seeds selects the range', { timeout: 120_000 }, () => {
    // The reporting seeds are not for tests to play on: the agent throws at its first decision, so no game is played
    // there, and the manifest, written before any game, still records the range.
    const manifestOf = (seeds: 'tuning' | 'reporting') => {
      const { ladder, agents } = ladderOf(faulty([0, 1]), 1);
      const result = runLadder({
        repoRoot,
        resultsRoot: join(scratch, `seeds-${seeds}`),
        at: AT,
        command: ['test'],
        seeds,
        ladder,
        agents,
        table: TABLE,
        salt: SALT,
      });
      const folder = result.folders.player as string;
      const summary = JSON.parse(readFileSync(join(folder, 'summary.json'), 'utf8')) as { matches: MatchSummary[] };
      expect(summary.matches[0]!.reportable).toBe(false);
      expect(summary.matches[0]!.statistics).toBeNull();
      const text = readFileSync(join(folder, 'manifest.json'), 'utf8');
      return JSON.parse(text) as { seeds: { battle: unknown[] } };
    };
    expect(manifestOf('reporting').seeds.battle[0]).toEqual(seed4(5_000_000));
    expect(manifestOf('tuning').seeds.battle[0]).toEqual(seed4(3_000_000));
  });

  it('--matches plays a subset, and an unknown name is refused', { timeout: 120_000 }, () => {
    const root = join(scratch, 'subset');
    const result = runLadder({
      repoRoot,
      resultsRoot: root,
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      pairs: 1,
      matches: ['max-damage:moves-first'],
      table: TABLE,
    });
    expect(Object.keys(result.folders)).toEqual(['player']);
    expect(result.lines).toHaveLength(1);
    expect(existsSync(join(root, 'oracle'))).toBe(false);
    const refused = join(scratch, 'unknown');
    expect(() =>
      runLadder({ repoRoot, resultsRoot: refused, at: AT, command: ['test'], seeds: 'tuning', pairs: 1, matches: ['max-damage:nobody'], table: TABLE }),
    ).toThrow(/unknown match/);
    expect(existsSync(refused)).toBe(false);
  });

  it('a match with more than 5% of its pairs incomplete is not reportable', { timeout: 120_000 }, () => {
    // Pairs 3 and 7, game 0 of each.
    const { ladder, agents } = ladderOf(faulty([6, 14]), 20);
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'faulty-two'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      ladder,
      agents,
      table: TABLE,
      salt: SALT,
    });
    const folder = result.folders.player as string;
    const summary = JSON.parse(readFileSync(join(folder, 'summary.json'), 'utf8')) as { matches: MatchSummary[] };
    expect(summary.matches[0]!.reportable).toBe(false);
    expect(summary.matches[0]!.statistics).toBeNull();
    const line = result.lines[0] as string;
    expect(line).toMatch(/incomplete 2/);
    expect(line).not.toContain('mean');
    expect(line).not.toContain('interval');
    expect(line).toContain('agent-error');
  });

  it('a match with exactly 5% of its pairs incomplete is reportable', { timeout: 120_000 }, () => {
    // Pair 3, game 0 only: 1 of 20.
    const { ladder, agents } = ladderOf(faulty([6]), 20);
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'faulty-one'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      ladder,
      agents,
      table: TABLE,
      salt: SALT,
    });
    const summary = JSON.parse(readFileSync(join(result.folders.player as string, 'summary.json'), 'utf8')) as { matches: MatchSummary[] };
    expect(summary.matches[0]!.reportable).toBe(true);
    expect(summary.matches[0]!.statistics).not.toBeNull();
    expect(summary.matches[0]!.pairs).toEqual({ played: 20, complete: 19, incomplete: 1 });
    expect(result.lines[0]).toContain('mean pair score');
  });

  it('breaks compromised games down by reason and by detail', { timeout: 120_000 }, () => {
    const thrower = faulty([0, 1], (n) => (n === 0 ? new AdapterError('protocol-exception', 'tracker failed') : new Error('plain')));
    const { ladder, agents } = ladderOf(thrower, 1);
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'breakdown'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      ladder,
      agents,
      table: TABLE,
      salt: SALT,
    });
    const summary = JSON.parse(readFileSync(join(result.folders.player as string, 'summary.json'), 'utf8')) as { matches: MatchSummary[] };
    expect(summary.matches[0]!.compromised).toEqual([
      { reason: 'agent-error', detail: null, games: 1 },
      { reason: 'calculator-error', detail: 'protocol-exception', games: 1 },
    ]);
    expect(result.lines[0]).toContain('calculator-error (protocol-exception) 1');
  });

  it('refuses a record in the wrong folder', { timeout: 60_000 }, () => {
    const root = join(scratch, 'wrong');
    const manifest = buildResultManifest({ repoRoot, command: ['test'], seeds: {}, packages: ['tsx'] });
    const { pairs } = pairsFor(FORMAT, 'tuning', 1);
    const [oracleRecord] = playMatch({
      format: FORMAT,
      agents: [oracleMaxDamage, movesFirst],
      pairs,
      provenance: provenanceOf(manifest),
      salt: SALT,
    });
    expect(() => writeLadderFolder(root, 'player', AT, 'tuning', manifest, [oracleRecord as GameRecord], [])).toThrow(/label/);
    expect(existsSync(join(root, 'player'))).toBe(false);
  });

  it('refuses a pair count out of range before creating anything', () => {
    for (const pairs of [600_000, 0]) {
      const root = join(scratch, `range-${pairs}`);
      expect(() => runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'tuning', pairs, table: TABLE })).toThrow(RangeError);
      expect(existsSync(root)).toBe(false);
    }
  });

  it('names the agents of the ladder by their ids', () => {
    const agents = ladderAgents(TABLE);
    for (const match of LADDER) {
      expect(agents[match.agent]?.info.id).toBe(match.agent);
      expect(agents[match.opponent]?.info.id).toBe(match.opponent);
      expect(match.pairs).toBe(1000);
    }
  });

  it('run.ts exits 2 for a bad argument', { timeout: 120_000 }, () => {
    for (const args of [['--pairs', 'x'], ['--pairs', '0'], ['--pairs', '600000'],['--seeds', 'baseline'], ['--matches', 'nocolon'], ['--matches', 'max-damage:nobody'], ['--salt', 'abc'], ['--salt'], ['--bogus'], ['--seeds']]) {
      const out = spawnSync(process.execPath, ['--import', 'tsx', runPath, ...args], {
        cwd: repoRoot,
        shell: false,
        encoding: 'utf8',
        timeout: 110_000,
      });
      if (out.error) throw out.error;
      expect(out.status).toBe(2);
    }
  });
});
