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
import { LOOK_AHEAD_DEFAULTS } from '@battlelens/payoff';
import { seed4 } from '@battlelens/testkit';
import { pairsFor } from '../suites/shared/seeds.js';
import { loadSetTable } from '../suites/sets/build.js';
import { resultFolderName } from '../suites/throughput/results.js';
import {
  FORMAT,
  LADDER,
  comparisonsOf,
  describeComparison,
  ladderAgents,
  ladderExitCode,
  oracleComparisonLines,
  playerComparisonLines,
  runLadder,
  writeLadderFolder,
} from '../suites/ladder/suite.js';
import type { LadderMatch, MatchSummary, OracleComparisons, PlayerComparisons } from '../suites/ladder/suite.js';
import type { PairStatistics } from '@battlelens/arena';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runPath = join(repoRoot, 'bench', 'suites', 'ladder', 'run.ts');
const AT = new Date('2026-12-06T00:00:00Z');
const SALT = '00112233445566778899aabbccddeeff';
const TABLE = loadSetTable(repoRoot);
const K1 = { k: 1, score: 'hp-and-fainted', rule: 'worst-case' };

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

/** The same agent under another id, which is what a match is summarised by. */
function named(agent: PlayerAgent, id: string): PlayerAgent {
  return { ...agent, info: { ...agent.info, id } };
}

function ladderOf(agent: PlayerAgent, pairs: number): { ladder: LadderMatch[]; agents: Record<string, PlayerAgent | typeof movesFirst> } {
  return {
    ladder: [{ agent: 'faulty', opponent: 'moves-first', pairs }],
    agents: { faulty: agent, 'moves-first': movesFirst },
  };
}

describe('ladder suite', () => {
  it('the ladder is the eleven matches of spec 6.12, in order, with their pairs', () => {
    expect(LADDER).toEqual([
      { agent: 'max-damage', opponent: 'moves-first', pairs: 1000 },
      { agent: 'max-damage', opponent: 'oracle-max-damage', pairs: 1000 },
      { agent: 'belief-max-damage', opponent: 'max-damage', pairs: 1000 },
      { agent: 'belief-max-damage', opponent: 'moves-first', pairs: 1000 },
      { agent: 'belief-max-damage', opponent: 'oracle-max-damage', pairs: 1000 },
      { agent: 'look-ahead', opponent: 'belief-max-damage', pairs: 200 },
      { agent: 'look-ahead', opponent: 'moves-first', pairs: 200 },
      { agent: 'look-ahead', opponent: 'oracle-max-damage', pairs: 200 },
      { agent: 'oracle-look-ahead', opponent: 'belief-max-damage', pairs: 200 },
      { agent: 'oracle-look-ahead', opponent: 'moves-first', pairs: 200 },
      { agent: 'oracle-look-ahead', opponent: 'oracle-max-damage', pairs: 200 },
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
    const result = runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'tuning', pairs: 1, table: TABLE, settings: K1 });
    const player = result.folders.player as string;
    const oracle = result.folders.oracle as string;
    expect(player.replaceAll('\\', '/')).toMatch(/\/player\/20261206T000000Z-ladder-tuning$/);
    expect(oracle.replaceAll('\\', '/')).toMatch(/\/oracle\/20261206T000000Z-ladder-tuning$/);
    for (const folder of [player, oracle]) {
      expect(readdirSync(folder).sort()).toEqual(['games.jsonl', 'manifest.json', 'summary.json']);
    }
    const playerRecords = lines(join(player, 'games.jsonl'));
    const oracleRecords = lines(join(oracle, 'games.jsonl'));
    expect(playerRecords).toHaveLength(10);
    expect(oracleRecords).toHaveLength(12);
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
      'look-ahead:belief-max-damage',
      'look-ahead:moves-first',
    ]);
    expect(oracleSummary.matches.map((m) => `${m.agent}:${m.opponent}`)).toEqual([
      'max-damage:oracle-max-damage',
      'belief-max-damage:oracle-max-damage',
      'look-ahead:oracle-max-damage',
      'oracle-look-ahead:belief-max-damage',
      'oracle-look-ahead:moves-first',
      'oracle-look-ahead:oracle-max-damage',
    ]);
    for (const m of [...playerSummary.matches, ...oracleSummary.matches]) expect(m.pairs.played).toBe(1);
    // The matches, then 4 player comparisons and 3 + 6 oracle comparisons.
    expect(result.lines).toHaveLength(LADDER.length + 13);
    expect(JSON.stringify(playerSummary)).not.toContain('oracle');
    const playerComparisons = (playerSummary as unknown as { comparisons: PlayerComparisons }).comparisons;
    const oracleComparisons = (oracleSummary as unknown as { comparisons: OracleComparisons }).comparisons;
    expect(Object.keys(playerComparisons)).toEqual(['rungs', 'hardFloor']);
    expect(Object.keys(oracleComparisons)).toEqual(['againstOracleMaxDamage', 'besideTheOracle']);
    expect(oracleComparisons.againstOracleMaxDamage.map((c) => c.agent)).toEqual(['max-damage', 'belief-max-damage', 'look-ahead']);
    expect(oracleComparisons.besideTheOracle.map((b) => b.opponent)).toEqual(['belief-max-damage', 'moves-first', 'oracle-max-damage']);
    for (const b of oracleComparisons.besideTheOracle) {
      expect(b.lookAhead.agent).toBe('look-ahead');
      expect(b.oracleLookAhead.agent).toBe('oracle-look-ahead');
      expect(b.lookAhead.opponent).toBe(b.opponent);
      expect(b.oracleLookAhead.opponent).toBe(b.opponent);
    }
    expect(result.lines.slice(LADDER.length)[0]).toMatch(/^rung max-damage vs moves-first: /);
    expect(result.lines.slice(LADDER.length)[3]).toMatch(/^hard floor look-ahead vs moves-first: /);
    expect(result.lines.slice(LADDER.length)[4]).toMatch(/^against the oracle max-damage vs oracle-max-damage: /);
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
      return JSON.parse(text) as { seeds: { battle: unknown[] }; lookAhead: unknown };
    };
    const reporting = manifestOf('reporting');
    // The caller made the agents, so the manifest names no look-ahead settings of its own.
    expect(reporting.lookAhead).toBeNull();
    expect(reporting.seeds.battle[0]).toEqual(seed4(5_000_000));
    expect(manifestOf('tuning').seeds.battle[0]).toEqual(seed4(3_000_000));
  });

  it('the hard-floor line says when the run is not the hard floor (tuning seeds, a quick look)', { timeout: 120_000 }, () => {
    const floorLine = (seeds: 'tuning', pairs: number | undefined) => {
      const agent = named(faulty([0, 1]), 'look-ahead');
      const result = runLadder({
        repoRoot,
        resultsRoot: join(scratch, `floor-${seeds}-${pairs ?? 'full'}`),
        at: AT,
        command: ['test'],
        seeds,
        ...(pairs === undefined ? {} : { pairs }),
        ladder: [{ agent: 'look-ahead', opponent: 'moves-first', pairs: 1 }],
        agents: { 'look-ahead': agent, 'moves-first': movesFirst },
        table: TABLE,
        salt: SALT,
      });
      return result.lines.find((line) => line.startsWith('hard floor ')) as string;
    };
    expect(floorLine('tuning', undefined)).toMatch(/ \(tuning seeds: not the hard floor\)$/);
    expect(floorLine('tuning', 1)).toMatch(/ \(quick look: not the hard floor\)$/);
    // The reporting seeds at full length add no note; that run is not played here (the reporting seeds are not for tests).
  });

  it('onMatch is called once per match, in order, with the match line', { timeout: 120_000 }, () => {
    const heard: string[] = [];
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'on-match'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      ladder: [
        { agent: 'faulty', opponent: 'moves-first', pairs: 1 },
        { agent: 'look-ahead', opponent: 'moves-first', pairs: 1 },
      ],
      agents: { faulty: faulty([0, 1]), 'look-ahead': named(faulty([0, 1]), 'look-ahead'), 'moves-first': movesFirst },
      table: TABLE,
      salt: SALT,
      onMatch: (line) => heard.push(line),
    });
    expect(heard).toHaveLength(2);
    expect(heard).toEqual(result.lines.slice(0, 2));
    expect(heard[0]).toMatch(/^faulty vs moves-first/);
    expect(heard[1]).toMatch(/^look-ahead vs moves-first/);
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
    // One match line, then the 4 player comparisons: no oracle comparisons for a run without an oracle folder.
    expect(result.lines).toHaveLength(5);
    expect(existsSync(join(root, 'oracle'))).toBe(false);
    const summary = JSON.parse(readFileSync(join(result.folders.player as string, 'summary.json'), 'utf8')) as {
      comparisons: PlayerComparisons;
    };
    // A comparison whose match was not played says so.
    expect(summary.comparisons.rungs[0]!.reportable).not.toBeNull();
    expect(summary.comparisons.rungs[1]).toEqual({
      agent: 'belief-max-damage',
      opponent: 'max-damage',
      reportable: null,
      mean: null,
      interval: null,
      beats: null,
    });
    expect(summary.comparisons.hardFloor.reportable).toBeNull();
    expect(result.lines[3]).toBe('rung look-ahead vs belief-max-damage: not played in this run, beats: not played');
    expect(result.lines[4]).toBe('hard floor look-ahead vs moves-first: not played in this run, met: not played (quick look: not the hard floor)');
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

  describe('comparisons', () => {
    function built(agent: string, opponent: string, interval: [number, number] | null): MatchSummary {
      const statistics =
        interval === null
          ? null
          : ({ meanPairScore: (interval[0] + interval[1]) / 2, interval: { low: interval[0], high: interval[1] } } as unknown as PairStatistics);
      return {
        agent,
        opponent,
        label: agent.startsWith('oracle') || opponent.startsWith('oracle') ? 'oracle' : 'player',
        pairs: { played: 10, complete: 10, incomplete: 0 } as unknown as PairStatistics['pairs'],
        reportable: interval !== null,
        statistics,
        compromised: [],
      };
    }

    it('lists, for each rung, whether it beats the rung below', () => {
      const { player } = comparisonsOf([
        built('max-damage', 'moves-first', [0.52, 0.6]),
        built('belief-max-damage', 'max-damage', [0.48, 0.6]),
        built('look-ahead', 'belief-max-damage', null),
      ]);
      expect(player.rungs.map((c) => `${c.agent}:${c.opponent}`)).toEqual([
        'max-damage:moves-first',
        'belief-max-damage:max-damage',
        'look-ahead:belief-max-damage',
      ]);
      expect(player.rungs[0]).toEqual({
        agent: 'max-damage',
        opponent: 'moves-first',
        reportable: true,
        mean: 0.56,
        interval: { low: 0.52, high: 0.6 },
        beats: true,
      });
      expect(player.rungs[1]!.beats).toBe(false);
      expect(player.rungs[2]).toEqual({
        agent: 'look-ahead',
        opponent: 'belief-max-damage',
        reportable: false,
        mean: null,
        interval: null,
        beats: null,
      });
      // The whole interval must be above 0.5, strictly.
      expect(comparisonsOf([built('max-damage', 'moves-first', [0.5, 0.6])]).player.rungs[0]!.beats).toBe(false);
      expect(describeComparison(player.rungs[0]!, 'beats')).toBe(
        'max-damage vs moves-first: mean 0.5600, 95% interval [0.5200, 0.6000], beats: yes',
      );
      expect(describeComparison(player.rungs[2]!, 'beats')).toBe(
        'look-ahead vs belief-max-damage: not reportable, no mean or interval, beats: not reportable',
      );
    });

    it('reports the hard floor, met or not, and still exits 0', () => {
      const met = comparisonsOf([built('look-ahead', 'moves-first', [0.7, 0.8])]).player;
      const notMet = comparisonsOf([built('look-ahead', 'moves-first', [0.4, 0.55])]).player;
      expect(met.hardFloor.beats).toBe(true);
      expect(notMet.hardFloor.beats).toBe(false);
      expect(playerComparisonLines(notMet)[3]).toBe(
        'hard floor look-ahead vs moves-first: mean 0.4750, 95% interval [0.4000, 0.5500], met: no',
      );
    });

    it('says on the hard-floor line when the run is not the hard floor', () => {
      const met = comparisonsOf([built('look-ahead', 'moves-first', [0.7, 0.8])]).player;
      expect(playerComparisonLines(met, ' (tuning seeds: not the hard floor)')[3]).toMatch(/, met: yes \(tuning seeds: not the hard floor\)$/);
      expect(playerComparisonLines(met, ' (quick look: not the hard floor)')[3]).toMatch(/, met: yes \(quick look: not the hard floor\)$/);
    });

    it('exits 0 with an unmet hard floor, a rung that does not beat the one below, and a match that is not reportable', () => {
      const all = comparisonsOf([
        built('max-damage', 'moves-first', [0.4, 0.45]),
        built('belief-max-damage', 'max-damage', [0.3, 0.4]),
        built('look-ahead', 'belief-max-damage', null),
        built('look-ahead', 'moves-first', [0.4, 0.5]),
      ]);
      expect(all.player.rungs.map((c) => c.beats)).toEqual([false, false, null]);
      expect(all.player.hardFloor.beats).toBe(false);
      expect(ladderExitCode(all)).toBe(0);
    });

    it('prints a null comparison as not played, not as a verdict', () => {
      const none = comparisonsOf([]);
      expect(describeComparison(none.player.hardFloor, 'met')).toBe('look-ahead vs moves-first: not played in this run, met: not played');
      expect(describeComparison(none.player.rungs[0]!, 'beats')).toBe('max-damage vs moves-first: not played in this run, beats: not played');
    });

    it('puts each rung\'s score against oracle-max-damage, and look-ahead beside oracle-look-ahead, in the oracle folder only', () => {
      const all = [
        built('max-damage', 'oracle-max-damage', [0.1, 0.2]),
        built('belief-max-damage', 'oracle-max-damage', [0.3, 0.4]),
        built('look-ahead', 'oracle-max-damage', [0.5, 0.6]),
        built('look-ahead', 'moves-first', [0.7, 0.8]),
        built('oracle-look-ahead', 'moves-first', [0.9, 0.95]),
      ];
      const { oracle, player } = comparisonsOf(all);
      expect(oracle.againstOracleMaxDamage.map((c) => c.mean)).toEqual([0.15000000000000002, 0.35, 0.55]);
      expect(oracle.besideTheOracle.map((b) => b.opponent)).toEqual(['belief-max-damage', 'moves-first', 'oracle-max-damage']);
      const moves = oracle.besideTheOracle[1]!;
      expect(moves.lookAhead.beats).toBe(true);
      expect(moves.oracleLookAhead.beats).toBe(true);
      // Not played in this run: every field null.
      expect(oracle.besideTheOracle[0]!.oracleLookAhead).toEqual({
        agent: 'oracle-look-ahead',
        opponent: 'belief-max-damage',
        reportable: null,
        mean: null,
        interval: null,
        beats: null,
      });
      expect(JSON.stringify(player)).not.toContain('oracle');
      expect(oracleComparisonLines(oracle)).toHaveLength(9);
    });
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
    expect(() => writeLadderFolder(root, 'player', AT, 'tuning', manifest, [oracleRecord as GameRecord], [], comparisonsOf([]).player)).toThrow(/label/);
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
      expect(match.pairs).toBe(match.agent.endsWith('look-ahead') ? 200 : 1000);
    }
  });

  it('look-ahead and oracle-look-ahead are made with the same settings, and the records say which', { timeout: 120_000 }, () => {
    const agents = ladderAgents(TABLE, K1);
    expect(agents['look-ahead']?.info.settings).toEqual(K1);
    expect(agents['oracle-look-ahead']?.info.settings).toEqual(K1);
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'settings'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      pairs: 1,
      matches: ['look-ahead:moves-first', 'oracle-look-ahead:moves-first'],
      table: TABLE,
      settings: K1,
      salt: SALT,
    });
    for (const folder of [result.folders.player as string, result.folders.oracle as string]) {
      const records = lines(join(folder, 'games.jsonl'));
      expect(records).toHaveLength(2);
      const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as { lookAhead: unknown };
      expect(manifest.lookAhead).toEqual(K1);
      for (const record of records) {
        const look = Object.values(record.agents).find((a) => a.id.endsWith('look-ahead'));
        expect(look?.settings).toEqual(K1);
      }
    }
  });

  it('a game with oracle-look-ahead is written under oracle/, and the writer refuses it under player/', { timeout: 120_000 }, () => {
    const result = runLadder({
      repoRoot,
      resultsRoot: join(scratch, 'label16'),
      at: AT,
      command: ['test'],
      seeds: 'tuning',
      pairs: 1,
      matches: ['oracle-look-ahead:moves-first'],
      table: TABLE,
      settings: K1,
      salt: SALT,
    });
    expect(result.folders.player).toBeUndefined();
    const oracleSummary = JSON.parse(readFileSync(join(result.folders.oracle as string, 'summary.json'), 'utf8')) as {
      comparisons: OracleComparisons;
    };
    // The look-ahead matches have the player label and were not played in this run.
    expect(oracleSummary.comparisons.besideTheOracle).toHaveLength(3);
    for (const b of oracleSummary.comparisons.besideTheOracle) {
      expect(b.lookAhead.reportable).toBeNull();
      expect(b.lookAhead.beats).toBeNull();
    }
    expect(result.lines.slice(1)).toEqual(oracleComparisonLines(result.comparisons.oracle));
    expect(result.lines).toHaveLength(10);
    const folder = (result.folders.oracle as string).replaceAll('\\', '/');
    expect(folder).toMatch(/\/oracle\/[^/]+$/);
    const records = lines(join(folder, 'games.jsonl'));
    expect(records.every((r) => r.label === 'oracle')).toBe(true);
    expect(() =>
      writeLadderFolder(join(scratch, 'label16-bad'), 'player', AT, 'tuning', {} as never, records, [], comparisonsOf([]).player),
    ).toThrow(/label 'oracle', not 'player'/);
    expect(existsSync(join(scratch, 'label16-bad'))).toBe(false);
  });

  it('runLadder refuses other settings on the reporting seeds, and settings together with agents, writing nothing', () => {
    const root = join(scratch, 'reporting-settings');
    // Each field alone, so a guard that compared only one of them fails.
    for (const settings of [K1, { ...LOOK_AHEAD_DEFAULTS, score: 'hp-difference' }, { ...LOOK_AHEAD_DEFAULTS, rule: 'worst-case' }]) {
      expect(() => runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'reporting', pairs: 1, table: TABLE, settings })).toThrow(TypeError);
    }
    expect(existsSync(root)).toBe(false);
    // Agents the caller made with other settings are refused on the reporting seeds too.
    expect(() =>
      runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'reporting', pairs: 1, table: TABLE, agents: ladderAgents(TABLE, K1) }),
    ).toThrow(/look-ahead was made with others/);
    expect(existsSync(root)).toBe(false);
    const { ladder, agents } = ladderOf(faulty([]), 1);
    expect(() =>
      runLadder({ repoRoot, resultsRoot: root, at: AT, command: ['test'], seeds: 'tuning', ladder, agents, table: TABLE, settings: K1 }),
    ).toThrow(TypeError);
    expect(existsSync(root)).toBe(false);
  });

  it('run.ts refuses --k, --score and --rule with --seeds reporting, and bad values, with exit 2 and nothing written', { timeout: 120_000 }, () => {
    const out = join(scratch, 'refused');
    for (const [args, text] of [
      [['--seeds', 'reporting', '--k', '1'], /refused with --seeds reporting/],
      [['--seeds', 'reporting', '--score', 'hp-difference'], /refused with --seeds reporting/],
      [['--seeds', 'reporting', '--rule', 'mean'], /refused with --seeds reporting/],
      [['--k', '0'], /--k must be a whole number/],
      [['--score', 'nope'], /--score must be one of/],
      [['--k', '1.5'], /--k must be a whole number/],
      [['--rule', 'toString'], /--rule must be one of/],
    ] as const) {
      const res = spawnSync(process.execPath, ['--import', 'tsx', runPath, '--results-dir', out, ...args], {
        cwd: repoRoot,
        shell: false,
        encoding: 'utf8',
        timeout: 110_000,
      });
      if (res.error) throw res.error;
      expect(res.status).toBe(2);
      expect(res.stderr).toMatch(text);
    }
    expect(existsSync(out)).toBe(false);
  });

  it('run.ts exits 0 when the hard floor and two rungs are not met (not played), and prints them', { timeout: 120_000 }, () => {
    const out = join(scratch, 'exit-zero');
    const res = spawnSync(
      process.execPath,
      ['--import', 'tsx', runPath, '--results-dir', out, '--matches', 'max-damage:moves-first', '--pairs', '1'],
      { cwd: repoRoot, shell: false, encoding: 'utf8', timeout: 110_000 },
    );
    if (res.error) throw res.error;
    // Standard error carries only the progress line, one per match played.
    expect(res.stderr).toMatch(/^\[1\/1\] max-damage vs moves-first: [^\n]*\n$/);
    expect(res.status).toBe(0);
    expect(res.stdout).not.toContain('[1/1]');
    expect(res.stdout).toContain('hard floor look-ahead vs moves-first: not played in this run, met: not played (quick look: not the hard floor)');
    expect(res.stdout).toContain('beats: not played');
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
