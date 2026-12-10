import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { choiceToAction, sameAction } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import type { SideId } from '@battlelens/core';
import { LOOK_AHEAD_DEFAULTS } from '@battlelens/payoff';
import { loadSetTable } from '../suites/sets/build.js';
import { InspectError, inspect, jsonSafe } from '../suites/inspect/inspect.js';
import { runLadder } from '../suites/ladder/suite.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runPath = join(repoRoot, 'bench', 'suites', 'inspect', 'run.ts');
const SALT = '00112233445566778899aabbccddeeff';
const TABLE = loadSetTable(repoRoot);
const tables = (id: string) => (id === TABLE.id ? TABLE : undefined);
const MATCHES = [
  'max-damage:moves-first',
  'belief-max-damage:max-damage',
  'look-ahead:moves-first',
  'oracle-look-ahead:moves-first',
  'look-ahead:oracle-max-damage',
];

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-inspect-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface Found {
  readonly record: GameRecord;
  readonly side: SideId;
  readonly file: string;
  readonly line: number;
}
const files: string[] = [];
const records = new Map<string, GameRecord[]>();

/** The first game of the run in which the agent played; the side it played. */
function gamesOf(id: string): Found[] {
  const found: Found[] = [];
  for (const file of files) {
    const list = records.get(file) ?? [];
    for (let line = 0; line < list.length; line++) {
      const record = list[line] as GameRecord;
      const side = (['p1', 'p2'] as const).find((s) => record.agents[s].id === id);
      if (side !== undefined && record.compromised === null) found.push({ record, side, file, line });
    }
  }
  return found;
}

function gameOf(id: string): Found {
  const first = gamesOf(id)[0];
  if (first === undefined) throw new Error(`no game of ${id}`);
  return first;
}

/** A document without the simulator's wall-clock `|t:|` lines, which differ between two replays. */
function withoutClock<T extends { observation: { [key: string]: unknown } }>(doc: T): T {
  const lines = (doc.observation['newLines'] as string[]).filter((l) => !l.startsWith('|t:|'));
  return { ...doc, observation: { ...doc.observation, newLines: lines } };
}

beforeAll(() => {
  const outcome = runLadder({
    repoRoot,
    resultsRoot: join(scratch, 'results'),
    at: new Date('2026-12-10T00:00:00Z'),
    command: ['inspect-test'],
    seeds: 'tuning',
    pairs: 1,
    matches: MATCHES,
    table: TABLE,
    settings: { ...LOOK_AHEAD_DEFAULTS, k: 1 },
    salt: SALT,
  });
  for (const folder of Object.values(outcome.folders)) {
    const file = join(folder, 'games.jsonl');
    files.push(file);
    records.set(
      file,
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l !== '')
        .map((l) => JSON.parse(l) as GameRecord),
    );
  }
}, 900_000);

describe('inspect (test 18)', () => {
  it.each(['max-damage', 'belief-max-damage', 'look-ahead', 'oracle-look-ahead'])(
    'writes the document for %s',
    { timeout: 300_000 },
    (id) => {
      const { record, side } = gameOf(id);
      const doc = inspect({ record, side, decision: 1, tables });
      expect(doc.side).toBe(side);
      expect(doc.decision).toBe(1);
      expect(doc.agent).toEqual(record.agents[side]);
      expect(doc.oracle).toBe(id === 'oracle-look-ahead');
      expect(doc.game.seed).toEqual(record.seed);
      expect(doc.observation['request']).toBeDefined();
      expect(doc.view.side).toBe(side);
      expect(doc.action.kind).toBe('move');
      const e = doc.explanation as Record<string, unknown>;
      expect(['rule', 'table']).toContain(e['took']);
      if (id === 'oracle-look-ahead') {
        expect(doc.observation['truth']).toBeDefined();
        expect(e['trueSets']).not.toBeNull();
      } else {
        expect(doc.observation['truth']).toBeUndefined();
      }
      if (id === 'max-damage') expect((e['moves'] as unknown[]).length).toBeGreaterThan(0);
      if (id === 'belief-max-damage') {
        expect((e['moves'] as { mean: unknown }[]).some((m) => typeof m.mean === 'number')).toBe(true);
        expect(e['belief']).not.toBeNull();
      }
      if (id === 'look-ahead' || id === 'oracle-look-ahead') {
        for (const key of ['samples' in e ? 'samples' : 'trueSets', 'table', 'scores', 'row']) expect(e[key]).not.toBeNull();
      }
      if (id === 'look-ahead') expect(e['beliefs']).not.toBeNull();
      // The document is JSON as it stands, the view included.
      expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
      // The same document twice: a replay decides the same way.
      expect(withoutClock(inspect({ record, side, decision: 1, tables }))).toEqual(withoutClock(doc));
    },
  );

  it('says so when the agent took the first listed action', { timeout: 300_000 }, () => {
    let seenFirst = false;
    let seenOther = false;
    for (const { record, side } of gamesOf('max-damage')) {
      for (let d = 1; d <= 120 && !seenFirst; d++) {
        let doc;
        try {
          doc = inspect({ record, side, decision: d, tables });
        } catch (error) {
          if (error instanceof InspectError && /does not exist/.test(error.message)) break;
          throw error;
        }
        const took = (doc.explanation as { took: string }).took;
        if (took === 'first-listed') {
          seenFirst = true;
          expect(doc.firstListed).toBe(true);
        } else if (took === 'rule') {
          seenOther = true;
          expect(typeof doc.firstListed).toBe('boolean');
        }
      }
      if (seenFirst) break;
    }
    expect(seenFirst).toBe(true);
    expect(seenOther).toBe(true);
  });

  it("makes the agent from the record's settings, not from today's defaults", { timeout: 300_000 }, () => {
    const { record, side } = gameOf('look-ahead');
    expect(record.agents[side].settings['k']).toBe(1);
    expect(LOOK_AHEAD_DEFAULTS.k).not.toBe(1);
    const doc = inspect({ record, side, decision: 1, tables });
    expect((doc.explanation as { samples: unknown[] }).samples).toHaveLength(1);
  });

  it('refuses a decision the side did not make', { timeout: 300_000 }, () => {
    const { record, side } = gameOf('max-damage');
    expect(() => inspect({ record, side, decision: 100_000, tables })).toThrow(InspectError);
  });

  describe('a record with one choice changed', () => {
    function tampered(found: Found): GameRecord {
      const other: SideId = found.side === 'p1' ? 'p2' : 'p1';
      const index = found.record.events.findIndex((e) => e.side === other);
      const event = found.record.events[index];
      if (event === undefined) throw new Error('no event of the other side');
      const choice = event.choice === 'move 1' ? 'move 2' : 'move 1';
      const events = found.record.events.map((e, i) => (i === index ? { ...e, choice } : e));
      return { ...found.record, events };
    }

    it('is refused', { timeout: 300_000 }, () => {
      const found = gameOf('max-damage');
      expect(() => inspect({ record: tampered(found), side: found.side, decision: 1, tables })).toThrow(InspectError);
    });

    it('makes run.ts exit 1 and write nothing', { timeout: 300_000 }, () => {
      const found = gameOf('max-damage');
      const file = join(scratch, 'tampered.jsonl');
      writeFileSync(file, `${JSON.stringify(tampered(found))}\n`);
      const out = join(scratch, 'tampered-out.json');
      const res = spawnSync(
        process.execPath,
        ['--import', 'tsx', runPath, '--games', file, '--game', '0', '--side', found.side, '--decision', '1', '--out', out],
        { cwd: repoRoot, shell: false, encoding: 'utf8', timeout: 250_000 },
      );
      if (res.error) throw res.error;
      expect(res.status).toBe(1);
      expect(res.stdout).toBe('');
      expect(existsSync(out)).toBe(false);
    });
  });

  it('run.ts writes the document of an untouched record and exits 0', { timeout: 300_000 }, () => {
    const found = gameOf('belief-max-damage');
    const out = join(scratch, 'doc.json');
    const res = spawnSync(
      process.execPath,
      ['--import', 'tsx', runPath, '--games', found.file, '--game', String(found.line), '--side', found.side, '--decision', '1', '--out', out],
      { cwd: repoRoot, shell: false, encoding: 'utf8', timeout: 250_000 },
    );
    if (res.error) throw res.error;
    expect(res.status).toBe(0);
    const doc = JSON.parse(readFileSync(out, 'utf8')) as { agent: { id: string } };
    expect(doc.agent.id).toBe('belief-max-damage');
  });

  it('inspects a later look-ahead decision against an oracle opponent', { timeout: 300_000 }, () => {
    const found = gamesOf('look-ahead').find((g) => g.record.agents[g.side === 'p1' ? 'p2' : 'p1'].kind === 'oracle');
    if (found === undefined) throw new Error('no look-ahead game against an oracle');
    const { record, side } = found;
    const mine = record.events.filter((e) => e.side === side);
    const d = Math.min(3, mine.length);
    expect(d).toBeGreaterThan(1);
    const doc = inspect({ record, side, decision: d, tables });
    expect(doc.decision).toBe(d);
    expect(sameAction(doc.action, choiceToAction((mine[d - 1] as { choice: string }).choice))).toBe(true);
    expect(doc.oracle).toBe(false);
  });

  it('refuses a record whose compromise the replay does not reproduce', { timeout: 300_000 }, () => {
    const { record, side } = gameOf('max-damage');
    const fabricated = { ...record, compromised: { reason: 'agent-error' as const, side, message: 'made up', detail: null } };
    expect(() => inspect({ record: fabricated, side, decision: 1, tables })).toThrow(/compromised/);
  });

  it('run.ts refuses an --out that exists, with exit 2', { timeout: 60_000 }, () => {
    const found = gameOf('max-damage');
    const out = join(scratch, 'exists.json');
    writeFileSync(out, 'keep');
    const res = spawnSync(
      process.execPath,
      ['--import', 'tsx', runPath, '--games', found.file, '--game', String(found.line), '--side', found.side, '--decision', '1', '--out', out],
      { cwd: repoRoot, shell: false, encoding: 'utf8', timeout: 55_000 },
    );
    if (res.error) throw res.error;
    expect(res.status).toBe(2);
    expect(readFileSync(out, 'utf8')).toBe('keep');
  });

  it('run.ts exits 2 on bad arguments', { timeout: 60_000 }, () => {
    const res = spawnSync(process.execPath, ['--import', 'tsx', runPath, '--side', 'p3'], {
      cwd: repoRoot,
      shell: false,
      encoding: 'utf8',
      timeout: 55_000,
    });
    if (res.error) throw res.error;
    expect(res.status).toBe(2);
  });

  it.each([
    ['an unknown agent', 'max-damage', (r: GameRecord, s: SideId) => ({ ...r, agents: { ...r.agents, [s]: { ...r.agents[s], id: 'no-such-agent' } } }), tables],
    ['another version', 'max-damage', (r: GameRecord, s: SideId) => ({ ...r, agents: { ...r.agents, [s]: { ...r.agents[s], version: '99' } } }), tables],
    ['a table it does not have', 'belief-max-damage', (r: GameRecord) => r, () => undefined],
  ])('refuses a record that names %s', { timeout: 300_000 }, (_name, id, change, lookup) => {
    const { record, side } = gameOf(id);
    expect(() => inspect({ record: change(record, side), side, decision: 1, tables: lookup })).toThrow(InspectError);
  });
});

describe('jsonSafe', () => {
  it('turns a Map into pairs and a Set into an array', () => {
    expect(jsonSafe({ m: new Map([['a', 1]]), s: new Set([2]) })).toEqual({ m: [['a', 1]], s: [2] });
  });
  it.each([[undefined], [Number.NaN], [() => 1], [new (class X {})()]])('refuses %s', (value) => {
    expect(() => jsonSafe({ field: value })).toThrow(InspectError);
  });
});
