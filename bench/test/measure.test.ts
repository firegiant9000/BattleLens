import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { create, legalActions, logOf, restore, snapshot, statusOf, step } from '@battlelens/sim-adapter';
import { fixtureTeam, mulberry32, randomActions, seed4 } from '@battlelens/testkit';
import {
  buildPositions,
  evaluateOnce,
  measureEvaluations,
  measurePlayouts,
  measureSnapshotRestore,
  teamsFor,
} from '../suites/throughput/measure.js';
import type { Position } from '../suites/throughput/measure.js';
import { createResultFolder, resultFolderName, writeResultFile } from '../suites/throughput/results.js';

const FORMATS: readonly FormatId[] = [toFormatId('gen9ou'), toFormatId('gen9randombattle')];
const TIMEOUT = { timeout: 60_000 };

const scratch = mkdtempSync(join(tmpdir(), 'battlelens-bench-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('resultFolderName', () => {
  it('is UTC, to the second, and the same for any offset', () => {
    expect(resultFolderName(new Date('2026-12-02T20:15:00.000Z'), 'throughput')).toBe('20261202T201500Z-throughput');
    expect(resultFolderName(new Date('2026-12-02T23:15:00+03:00'), 'throughput')).toBe('20261202T201500Z-throughput');
  });
});

describe('createResultFolder', () => {
  it('creates a missing results root and the folder, and refuses to reuse it', () => {
    const root = join(scratch, 'a', 'results');
    const name = '20261202T201500Z-throughput';
    const folder = createResultFolder(root, name);
    expect(readdirSync(root)).toEqual([name]);
    writeFileSync(join(folder, 'keep.txt'), 'kept');
    expect(() => createResultFolder(root, name)).toThrow(/refusing to write into .*already exists/);
    expect(readFileSync(join(folder, 'keep.txt'), 'utf8')).toBe('kept');
  });

  it('refuses when a file has that name', () => {
    const name = '20261202T201501Z-throughput';
    writeFileSync(join(scratch, name), 'a file');
    expect(() => createResultFolder(scratch, name)).toThrow(/refusing to write into .*already exists/);
    expect(readFileSync(join(scratch, name), 'utf8')).toBe('a file');
  });

  it.each(['../x', 'a/b', '20261202T201500Z-', 'x'])('rejects the name %s and creates nothing', (name) => {
    const root = join(scratch, 'rejects');
    expect(() => createResultFolder(root, name)).toThrow(TypeError);
    expect(existsSync(root)).toBe(false);
    expect(existsSync(join(scratch, 'x'))).toBe(false);
  });
});

describe('writeResultFile', () => {
  it('writes a file, never overwrites it, and rejects path-like names', () => {
    const folder = createResultFolder(scratch, '20261202T201502Z-throughput');
    writeResultFile(folder, 'result.json', 'first');
    expect(() => writeResultFile(folder, 'result.json', 'second')).toThrow();
    expect(readFileSync(join(folder, 'result.json'), 'utf8')).toBe('first');
    expect(() => writeResultFile(folder, '../x.json', 'no')).toThrow(TypeError);
    expect(() => writeResultFile(folder, 'a/b.json', 'no')).toThrow(TypeError);
    expect(readdirSync(folder)).toEqual(['result.json']);
  });

  it.each(['raw.json:x', 'NUL', 'con.txt', 'Com1.log', 'lpt9', '.hidden', 'a..b', 'a.', 'raw.json.', 'COM0', 'lpt0.txt'])('rejects %s and creates nothing', (name) => {
    const folder = createResultFolder(scratch, `20261202T201503Z-bad-${name.replace(/[^a-z0-9]/gi, '').toLowerCase()}`);
    expect(() => writeResultFile(folder, name, 'no')).toThrow(TypeError);
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe('teamsFor', () => {
  it('gen9ou swaps the two fixture teams between odd and even games', () => {
    const teams = teamsFor(toFormatId('gen9ou'));
    expect(teams(1)).toEqual({ p1: fixtureTeam('OU_A'), p2: fixtureTeam('OU_B') });
    expect(teams(2)).toEqual({ p1: fixtureTeam('OU_B'), p2: fixtureTeam('OU_A') });
  });

  it('gen9randombattle repeats for one game number and differs for another', () => {
    const teams = teamsFor(toFormatId('gen9randombattle'));
    expect(teams(3)).toEqual(teams(3));
    expect(teams(3)).not.toEqual(teams(4));
  });

  it('throws for a format it has no teams for', () => {
    expect(() => teamsFor(toFormatId('gen9nationaldex'))).toThrow();
  });
});

// The simulator writes the wall-clock second into its log as "|t:|<seconds>" lines. They are no part of the
// game, and two runs can fall on different seconds, so every comparison of logs or snapshots leaves them out.
const isClockLine = (line: unknown): boolean => typeof line === 'string' && line.startsWith('|t:|');

function withoutClockLines(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((item) => !isClockLine(item)).map(withoutClockLines);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutClockLines(item)]));
  }
  return value;
}

const gameLog = (battle: Parameters<typeof logOf>[0]): string => logOf(battle).filter((line) => !isClockLine(line)).join('\n');

function build(format: FormatId, count = 2): Position[] {
  const result = buildPositions({ format, teams: teamsFor(format), count, firstSeed: 500 });
  expect(result.errors).toEqual([]);
  return result.record.positions;
}

describe.each(FORMATS)('buildPositions, %s', (format) => {
  it('keeps live positions where both sides can act, and repeats exactly', TIMEOUT, () => {
    const first = build(format);
    expect(first).toHaveLength(2);
    for (const position of first) {
      expect(typeof position.snapshot).toBe('string');
      const battle = restore(position.snapshot);
      expect(statusOf(battle).ended).toBe(false);
      expect(legalActions(battle, 'p1', 'omniscient').length).toBeGreaterThan(0);
      expect(legalActions(battle, 'p2', 'omniscient').length).toBeGreaterThan(0);
    }
    const second = build(format);
    expect(second.map((p) => [p.game, p.decisions, p.turn])).toEqual(first.map((p) => [p.game, p.decisions, p.turn]));
    const parsed = (positions: Position[]) => positions.map((p) => withoutClockLines(JSON.parse(p.snapshot)));
    expect(parsed(second)).toEqual(parsed(first));
  });
});

describe('buildPositions reports instead of hiding', () => {
  it('returns errors and no positions for unusable teams', TIMEOUT, () => {
    const format = toFormatId('gen9ou');
    const result = buildPositions({ format, teams: () => ({ p1: '', p2: '' }), count: 1, firstSeed: 500 });
    expect(result.record.positions).toEqual([]);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});

function corrupt(position: Position): Position {
  return { ...position, snapshot: 'not json' };
}

/** Plays seeded games until one side has no legal action while the battle is still going. */
function findOneSidedPosition(format: FormatId): Position | null {
  const teams = teamsFor(format);
  for (let game = 0; game < 40; game++) {
    const battle = create({ format, seed: seed4(7000 + game), teams: teams(game) });
    const random = mulberry32(7001 + game);
    for (let decisions = 1; decisions <= 60 && !statusOf(battle).ended; decisions++) {
      step(battle, randomActions(battle, random));
      const status = statusOf(battle);
      if (status.ended) break;
      const p1 = legalActions(battle, 'p1', 'omniscient').length;
      const p2 = legalActions(battle, 'p2', 'omniscient').length;
      if ((p1 === 0) !== (p2 === 0)) {
        return { format, game, decisions, turn: status.turn, snapshot: snapshot(battle) };
      }
    }
  }
  return null;
}

describe.each(FORMATS)('measuring, %s', (format) => {
  let positions: Position[] = [];
  beforeAll(() => {
    positions = build(format, 3);
    expect(positions).toHaveLength(3);
  }, 60_000);

  it('measureSnapshotRestore gives one entry per position', TIMEOUT, () => {
    const { record, errors } = measureSnapshotRestore(positions, 3);
    expect(errors).toEqual([]);
    expect(record.perPosition).toHaveLength(positions.length);
    for (const [i, entry] of record.perPosition.entries()) {
      expect(entry.position).toBe(i);
      expect(entry.iterations).toBe(3);
      expect(entry.snapshotChars).toBe(positions[i]?.snapshot.length);
    }
  });

  it.each([1, 2])('measureEvaluations with %i seed(s) counts every joint action under every seed', TIMEOUT, (seeds) => {
    const position = positions[0];
    if (!position) throw new Error('no position was built');
    const before = position.snapshot;
    const turnBefore = statusOf(restore(before)).turn;
    const { record, errors } = measureEvaluations([position], seeds);
    expect(errors).toEqual([]);
    const battle = restore(position.snapshot);
    const entry = record.perPosition[0];
    expect(entry?.p1Actions).toBe(legalActions(battle, 'p1', 'omniscient').length);
    expect(entry?.p2Actions).toBe(legalActions(battle, 'p2', 'omniscient').length);
    expect(entry?.evaluations).toBe((entry?.p1Actions ?? 0) * (entry?.p2Actions ?? 0) * seeds);
    expect(entry?.failed).toBe(0);
    expect(position.snapshot).toBe(before);
    expect(statusOf(restore(position.snapshot)).turn).toBe(turnBefore);
  });

  it('evaluateOnce steps the position and lets the seed change the outcome', TIMEOUT, () => {
    const position = positions[0];
    if (!position) throw new Error('no position was built');
    const battle = restore(position.snapshot);
    const p1 = legalActions(battle, 'p1', 'omniscient');
    const p2 = legalActions(battle, 'p2', 'omniscient');
    const logBefore = logOf(battle);
    const seedA = seed4(90000);
    const seedB = seed4(90013);
    let seedMatters = false;
    for (const a of p1) {
      for (const b of p2) {
        const first = evaluateOnce(position.snapshot, a, b, seedA);
        const second = evaluateOnce(position.snapshot, a, b, seedB);
        expect(logOf(first.battle).length).toBeGreaterThan(logBefore.length);
        if (gameLog(first.battle) !== gameLog(second.battle)) seedMatters = true;
      }
    }
    expect(seedMatters).toBe(true);
  });

  it('a corrupted position is named in errors while the others are measured in full', TIMEOUT, () => {
    const mixed = [positions[0], corrupt(positions[1] as Position), positions[2]] as Position[];
    const sr = measureSnapshotRestore(mixed, 2);
    expect(sr.record.perPosition.map((e) => e.position)).toEqual([0, 2]);
    expect(sr.errors).toHaveLength(1);
    expect(sr.errors[0]?.message).toContain('position 1');
    const ev = measureEvaluations(mixed, 1);
    expect(ev.record.perPosition.map((e) => e.position)).toEqual([0, 2]);
    for (const entry of ev.record.perPosition) {
      expect(entry.evaluations).toBe(entry.p1Actions * entry.p2Actions);
      expect(entry.failed).toBe(0);
    }
    expect(ev.errors).toHaveLength(1);
    expect(ev.errors[0]?.message).toContain('position 1');
  });

  it('measureEvaluations reports a position where one side cannot act', TIMEOUT, () => {
    const oneSided = findOneSidedPosition(format);
    if (!oneSided) throw new Error(`no one-sided position found for ${format} in 40 games`);
    const { record, errors } = measureEvaluations([positions[0] as Position, oneSided], 1);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('position 1');
    expect(errors[0]?.message).toContain(`game ${oneSided.game}`);
    expect(record.perPosition).toHaveLength(2);
    expect(record.perPosition[1]?.evaluations).toBe(0);
    expect(record.perPosition[1]?.failed).toBe(0);
  });

  it('measurePlayouts runs seeded playouts to the end', TIMEOUT, () => {
    const options = { format, teams: teamsFor(format), seeds: [1, 2] };
    const first = measurePlayouts(options);
    expect(first.errors).toEqual([]);
    expect(first.record.playouts).toBe(2);
    expect(first.record.failed).toBe(0);
    expect(first.record.ended).toBe(2);
    expect(first.record.decisions).toBeGreaterThan(0);
    const second = measurePlayouts(options);
    expect(second.record.decisions).toBe(first.record.decisions);
    expect(second.record.turns).toBe(first.record.turns);
  });

  it('measurePlayouts counts a seed whose teams could not be chosen as failed and names it', TIMEOUT, () => {
    const teams = teamsFor(format);
    const { record, errors } = measurePlayouts({
      format,
      teams: (seed) => {
        if (seed === 2) throw new Error('no teams for this seed');
        return teams(seed);
      },
      seeds: [1, 2],
    });
    expect(record.playouts).toBe(1);
    expect(record.failed).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain('seed 2');
  });

  it('measurePlayouts counts a playout that errors as failed only', TIMEOUT, () => {
    const teams = teamsFor(format);
    const { record, errors } = measurePlayouts({
      format,
      teams: (seed) => (seed === 2 ? { p1: '', p2: '' } : teams(seed)),
      seeds: [1, 2],
    });
    expect(record.playouts).toBe(1);
    expect(record.failed).toBe(1);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.message).toContain('seed 2');
  });
});
