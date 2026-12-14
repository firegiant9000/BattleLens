import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { movesFirst, random } from '@battlelens/agents';
import { playMatch, provenanceOf } from '@battlelens/arena';
import type { GameRecord } from '@battlelens/arena';
import { buildResultManifest } from '@battlelens/core';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { FORMAT } from '../suites/baseline/suite.js';
import { RecordShapeError, checkRecordShape, parseRecordLine } from '../suites/shared/record-shape.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runPath = join(repoRoot, 'bench', 'suites', 'inspect', 'run.ts');
const scratch = mkdtempSync(join(tmpdir(), 'battlelens-record-shape-'));
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let real: GameRecord;
beforeAll(() => {
  const manifest = buildResultManifest({ repoRoot, command: ['test'], seeds: {}, packages: ['tsx'] });
  const seeds = [seed4(1), seed4(2)];
  const [record] = playMatch({
    format: FORMAT,
    agents: [movesFirst, random],
    pairs: [
      {
        seed: seed4(3),
        teams: {
          p1: { packed: generateTeam(FORMAT, seeds[0]!), source: { kind: 'generated', seed: seeds[0]! } },
          p2: { packed: generateTeam(FORMAT, seeds[1]!), source: { kind: 'fixture', id: 'fx' } },
        },
      },
    ],
    provenance: provenanceOf(manifest),
    salt: '00112233445566778899aabbccddeeff',
  });
  real = record as GameRecord;
}, 60_000);

/** A deep copy of the real record as a plain object, changed by `edit`, as text. */
function mutated(edit: (r: any) => void): string {
  const copy = JSON.parse(JSON.stringify(real));
  edit(copy);
  return JSON.stringify(copy);
}

function messageOf(text: string, line = 7): string {
  try {
    parseRecordLine(text, line);
  } catch (error) {
    expect(error).toBeInstanceOf(RecordShapeError);
    return (error as Error).message;
  }
  throw new Error('the line was not refused');
}

describe('record shape', { timeout: 60_000 }, () => {
  it('passes a real record, as a value and as a line', () => {
    expect(checkRecordShape(JSON.parse(JSON.stringify(real)), 1)).toEqual(real);
    expect(parseRecordLine(JSON.stringify(real), 1)).toEqual(real);
  });

  it('passes a compromised record', () => {
    const text = mutated((r) => {
      r.compromised = { reason: 'agent-error', side: 'p1', message: 'boom', detail: null };
    });
    expect(parseRecordLine(text, 1).compromised?.reason).toBe('agent-error');
    const sideless = mutated((r) => {
      r.compromised = { reason: 'simulator-error', side: null, message: 'x', detail: 'y' };
    });
    expect(parseRecordLine(sideless, 1).compromised?.side).toBeNull();
  });

  it('passes the other legal forms of the optional parts', () => {
    expect(() => parseRecordLine(mutated((r) => (r.pair = null)), 1)).not.toThrow();
    expect(() => parseRecordLine(mutated((r) => (r.result.winner = null)), 1)).not.toThrow();
    expect(() => parseRecordLine(mutated((r) => (r.result.winner = 'tie')), 1)).not.toThrow();
    expect(() =>
      parseRecordLine(
        mutated((r) => {
          r.events.push({ side: 'p1', choice: 'move 9', outcome: 'refused', reason: 'no' });
          r.events.push({ side: 'p2', choice: 'default', outcome: 'failed', message: 'no' });
        }),
        1,
      ),
    ).not.toThrow();
  });

  it('refuses a line that is not JSON, with the line number', () => {
    const message = messageOf('{"schema": 1,', 12);
    expect(message).toContain('line 12');
    expect(message).toMatch(/not JSON/);
  });

  it('refuses a line that is not an object', () => {
    expect(messageOf('[1]', 3)).toContain('line 3');
    expect(messageOf('null', 3)).toContain('line 3');
  });

  it('refuses a missing field, naming line and field', () => {
    const message = messageOf(mutated((r) => delete r.logHash), 5);
    expect(message).toContain('line 5');
    expect(message).toContain('logHash');
    expect(message).toMatch(/missing/);
  });

  it('refuses a missing nested field, naming its path', () => {
    const message = messageOf(mutated((r) => delete r.agents.p2.version));
    expect(message).toContain('agents.p2.version');
    expect(messageOf(mutated((r) => delete r.result.turns))).toContain('result.turns');
    expect(messageOf(mutated((r) => delete r.provenance.os.arch))).toContain('provenance.os.arch');
  });

  it('refuses a field of the wrong type, naming line and field', () => {
    const message = messageOf(mutated((r) => (r.result.turns = 'many')), 9);
    expect(message).toContain('line 9');
    expect(message).toContain('result.turns');
    expect(messageOf(mutated((r) => (r.schema = 2)))).toContain('schema');
    expect(messageOf(mutated((r) => (r.label = 'other')))).toContain('label');
    expect(messageOf(mutated((r) => (r.events = {})))).toContain('events');
    expect(messageOf(mutated((r) => (r.events[0].outcome = 'maybe')))).toContain('events[0].outcome');
    expect(messageOf(mutated((r) => (r.seed = [1, 2, 3])))).toContain('seed');
    expect(messageOf(mutated((r) => (r.teams.p1.packed = 4)))).toContain('teams.p1.packed');
    expect(messageOf(mutated((r) => (r.provenance.dirty = 'no')))).toContain('provenance.dirty');
    expect(messageOf(mutated((r) => (r.compromised = { reason: 'bad', side: null, message: '', detail: null })))).toContain(
      'compromised.reason',
    );
  });

  it('is what inspect applies to the line it reads', () => {
    const file = join(scratch, 'games.jsonl');
    writeFileSync(file, `${JSON.stringify(real)}\n${mutated((r) => delete r.logHash)}\n`);
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', runPath, '--games', file, '--game', '1', '--side', 'p1', '--decision', '1'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('line 2');
    expect(result.stderr).toContain('logHash');
  });
});
