import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { agentSeed, playGame, provenanceOf } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { AdapterError } from '@battlelens/core';
import type { payoffTable } from '@battlelens/payoff';
import { beliefMaxDamage } from '@battlelens/reasoning-agents';
import { pairsFor } from '../suites/shared/seeds.js';
import { loadSetTable } from '../suites/sets/build.js';
import {
  FORMAT, MAX_FAILED, MIN_DECISIONS, MIN_GAMES, describeFailures, runFailures, stageOf, summariseFailures,
} from '../suites/look-ahead-failures/suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runPath = join(repoRoot, 'bench', 'suites', 'look-ahead-failures', 'run.ts');
const AT = new Date('2026-12-08T00:00:00Z');
const SALT = '00112233445566778899aabbccddeeff';
const TABLE = loadSetTable(repoRoot);

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-look-ahead-failures-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('look-ahead failures suite', () => {
  it('runs, counts its decisions and writes its folder', { timeout: 600_000 }, () => {
    const root = join(scratch, 'run');
    const out = runFailures({ repoRoot, resultsRoot: root, at: AT, command: ['test'], games: 2, k: 2, table: TABLE, salt: SALT });
    expect(out.summary.decisions).toBeGreaterThan(0);
    // Real positions can fail (that is what the measurement counts); the count and the groups must agree.
    expect(out.summary.failed).toBe(out.summary.failures.reduce((sum, f) => sum + f.decisions, 0));
    expect(out.summary.failed).toBeLessThan(out.summary.decisions);
    expect(out.summary.enough).toBe(false);
    expect(out.summary.withinThreshold).toBe(false);
    expect(out.summary.games).toBe(2);
    expect(out.summary.k).toBe(2);
    expect(out.summary.table).toBe(TABLE.id);
    expect(out.summary.msPerDecision.mean).toBeGreaterThan(0);
    expect(out.folder).toBe(join(root, 'player', '20261208T000000Z-look-ahead-failures'));
    for (const file of ['manifest.json', 'games.jsonl', 'summary.json']) expect(existsSync(join(out.folder, file))).toBe(true);
    // Time is read and printed, never recorded in a game or the manifest.
    expect(readFileSync(join(out.folder, 'games.jsonl'), 'utf8')).not.toMatch(/msPerDecision/);
    expect(readFileSync(join(out.folder, 'manifest.json'), 'utf8')).not.toMatch(/msPerDecision/);
    expect(JSON.parse(readFileSync(join(out.folder, 'summary.json'), 'utf8'))).toEqual(out.summary);
    expect(out.lines.join('\n')).toMatch(/ms per decision/);

    // Ruling (a): the look-ahead changes no game. Pair 0 played by plain belief-max-damage on both sides, with the
    // suite's agent seeds and the provenance of the manifest it wrote, has the same events and log hash (not the whole record: its agents section names the measuring agent).
    const manifest = JSON.parse(readFileSync(join(out.folder, 'manifest.json'), 'utf8'));
    const pair = pairsFor(FORMAT, 'measurement', 2).pairs[0] as ReturnType<typeof pairsFor>['pairs'][number];
    const plain = playGame({
      format: FORMAT,
      seed: pair.seed,
      teams: pair.teams,
      agents: { p1: beliefMaxDamage(TABLE), p2: beliefMaxDamage(TABLE) },
      agentSeeds: { p1: agentSeed(SALT, pair.seed, 'p1', 0), p2: agentSeed(SALT, pair.seed, 'p2', 0) },
      provenance: provenanceOf(manifest),
      pair: { index: 0, game: 0 },
    });
    const first = (readFileSync(join(out.folder, 'games.jsonl'), 'utf8').split('\n')[0] as string);
    expect(JSON.parse(first).events).toEqual(JSON.parse(JSON.stringify(plain.events)));
    expect(JSON.parse(first).logHash).toBe(plain.logHash);

    // Ruling (b): a second run with the same salt writes the same games, byte for byte.
    const again = runFailures({ repoRoot, resultsRoot: join(scratch, 'again'), at: AT, command: ['test'], games: 2, k: 2, table: TABLE, salt: SALT });
    expect(readFileSync(join(again.folder, 'games.jsonl'), 'utf8')).toBe(readFileSync(join(out.folder, 'games.jsonl'), 'utf8'));
  });

  it('counts a failure caused on purpose, by reason and message, and the game goes on', { timeout: 600_000 }, () => {
    let calls = 0;
    const payoff: typeof payoffTable = (view) => {
      calls += 1;
      if (calls % 3 === 0) throw new AdapterError('position-exception', 'made to fail');
      // The calls that do not fail answer with an empty table, so only the injected failure is counted.
      return { side: view.side, rows: [], samples: [] };
    };
    const out = runFailures({
      repoRoot, resultsRoot: join(scratch, 'fail'), at: AT, command: ['test'], games: 2, k: 2, table: TABLE, salt: SALT, payoff,
    });
    const n = Math.floor(calls / 3);
    expect(n).toBeGreaterThan(0);
    expect(out.summary.decisions).toBe(calls);
    expect(out.summary.failed).toBe(n);
    expect(out.summary.failures).toEqual([
      { reason: 'position-exception', stage: 'other', message: 'made to fail', decisions: n, firstGame: 0, firstTurn: expect.any(Number) },
    ]);
    expect(out.summary.compromised).toEqual([]);
  });

  const described = (s: number, cause: string) =>
    new AdapterError('position-exception', `sample ${s} could not be described: ${cause}`, {
      cause: new AdapterError('position-exception', cause),
    });
  const throwing = (errors: Error[]): typeof payoffTable => {
    let calls = 0;
    return (view) => {
      calls += 1;
      const error = errors[calls - 1];
      if (error !== undefined) throw error;
      return { side: view.side, rows: [], samples: [] };
    };
  };

  it('names the cause: wrappers differing only in embedded data are one group, by stage and innermost message', { timeout: 600_000 }, () => {
    const out = runFailures({
      repoRoot, resultsRoot: join(scratch, 'one'), at: AT, command: ['test'], games: 1, k: 2, table: TABLE, salt: SALT,
      // The second cause is not an Error: its text is the message.
      payoff: throwing([described(3, 'boom'), new AdapterError('position-exception', 'sample 5 could not be described: boom', { cause: 'boom' })]),
    });
    expect(out.summary.failures).toEqual([
      { reason: 'position-exception', stage: 'describe', message: 'boom', decisions: 2, firstGame: 0, firstTurn: expect.any(Number) },
    ]);
    expect(describeFailures(out.summary).at(-1)).toMatch(/^failure position-exception \(describe\): boom \(decisions 2, first game 0 turn \d+\)$/);
  });

  it('two different causes in the same stage are two groups', { timeout: 600_000 }, () => {
    const out = runFailures({
      repoRoot, resultsRoot: join(scratch, 'two'), at: AT, command: ['test'], games: 1, k: 2, table: TABLE, salt: SALT,
      payoff: throwing([described(3, 'boom'), described(3, 'bang')]),
    });
    expect(out.summary.failures.map((f) => [f.stage, f.message, f.decisions])).toEqual([
      ['describe', 'bang', 1],
      ['describe', 'boom', 1],
    ]);
  });

  it('maps the wrapper messages of payoffTable to stages', () => {
    expect(stageOf('sample 7 could not be described: x')).toBe('describe');
    expect(stageOf('the columns could not be read from the rebuilt position: x')).toBe('columns');
    expect(stageOf('the position could not be rebuilt: x')).toBe('rebuild');
    expect(stageOf('the row {"a":1} could not be submitted: x')).toBe('submit');
    expect(stageOf('the turn for the row {} and the column {} failed: x')).toBe('turn');
    expect(stageOf('made to fail')).toBe('other');
  });

  it('states the threshold as a rate and groups failures most frequent first', () => {
    expect([MIN_DECISIONS, MIN_GAMES, MAX_FAILED]).toEqual([6_000, 200, 5]);
    const failed = (game: number, reason: string, message: string) => ({ game, turn: game + 1, reason, stage: 'other', message });
    const seen = (decisions: number, failures: ReturnType<typeof failed>[]) => ({ decisions, failed: failures, times: [3, 1, 2, 4] });
    const some = [failed(4, 'b', 'x'), failed(1, 'a', 'y'), failed(2, 'a', 'y')];
    const s = summariseFailures(seen(6_000, some), [], 200, 4, 't');
    expect(s.failures).toEqual([
      { reason: 'a', stage: 'other', message: 'y', decisions: 2, firstGame: 1, firstTurn: 2 },
      { reason: 'b', stage: 'other', message: 'x', decisions: 1, firstGame: 4, firstTurn: 5 },
    ]);
    expect(s.enough).toBe(true);
    expect(s.withinThreshold).toBe(true);
    expect(s.msPerDecision).toEqual({ mean: 2.5, median: 2.5, p95: 4 });
    const six = [...some, failed(5, 'c', 'z'), failed(6, 'c', 'z'), failed(7, 'c', 'z')];
    expect(summariseFailures(seen(6_000, six), [], 200, 4, 't').withinThreshold).toBe(false);
    expect(summariseFailures(seen(12_000, six), [], 200, 4, 't').withinThreshold).toBe(true);
    expect(summariseFailures(seen(5_999, []), [], 200, 4, 't').withinThreshold).toBe(false);
    expect(summariseFailures(seen(6_000, []), [], 199, 4, 't').withinThreshold).toBe(false);
    // A compromised game cuts its decisions short: with one, the summary is not within threshold, and the lines say why.
    const cut = { compromised: { reason: 'agent-timeout', detail: null } } as unknown as GameRecord;
    const withCut = summariseFailures(seen(6_000, []), [cut], 200, 4, 't');
    expect(withCut.enough).toBe(true);
    expect(withCut.withinThreshold).toBe(false);
    expect(describeFailures(withCut)[1]).toMatch(/within threshold false \(1 compromised games\)/);
    expect(summariseFailures(seen(6_000, []), [{ compromised: null } as unknown as GameRecord], 200, 4, 't').withinThreshold).toBe(true);
  });

  it('run.ts exits 2 without --k and for a bad argument', { timeout: 120_000 }, () => {
    for (const args of [[], ['--games', '5'], ['--k', 'x'], ['--k', '0'], ['--k', '2', '--games', '0'], ['--k', '2', '--salt', 'abc'], ['--k']]) {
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
