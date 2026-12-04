import { beforeEach, describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action } from '@battlelens/core';
import { create, generateTeam, legalActions, playerLogOf, requestOf, statusOf, step } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import { StreamRewrittenError, playerObservation } from '../src/index.js';

const FORMAT = toFormatId('gen9randombattle');

function newBattle(): SimBattle {
  return create({
    format: FORMAT,
    seed: toSeed([5, 6, 7, 8]),
    teams: { p1: generateTeam(FORMAT, toSeed([1, 11, 12, 13])), p2: generateTeam(FORMAT, toSeed([1, 21, 22, 23])) },
  });
}

function turn(battle: SimBattle): void {
  step(battle, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
}

describe('playerObservation', () => {
  let battle: SimBattle;
  beforeEach(() => {
    battle = newBattle();
  });

  it('holds exactly the six fields, as plain data', () => {
    const o = playerObservation(battle, FORMAT, 'p1', { handed: [] }, null);
    expect(Object.keys(o).sort()).toEqual(['format', 'legalActions', 'newLines', 'refused', 'request', 'side']);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(o.request).toBe(requestOf(battle, 'p1'));
    expect(o.legalActions).toEqual(legalActions(battle, 'p1', 'player'));
    expect(o.newLines).toEqual(playerLogOf(battle, 'p1'));
  });

  it('hands each line over once', () => {
    const stream = { handed: [] as string[] };
    const first = playerObservation(battle, FORMAT, 'p1', stream, null);
    expect(first.newLines.length).toBeGreaterThan(0);
    const before = playerLogOf(battle, 'p1').length;
    turn(battle);
    const second = playerObservation(battle, FORMAT, 'p1', stream, null);
    expect(second.newLines).toEqual(playerLogOf(battle, 'p1').slice(before));
    expect(second.newLines.length).toBeGreaterThan(0);
    expect(stream.handed).toEqual(playerLogOf(battle, 'p1'));
    expect(playerObservation(battle, FORMAT, 'p1', stream, null).newLines).toEqual([]);
  });

  it('is not changed by what an agent does to an earlier observation', () => {
    const stream = { handed: [] as string[] };
    const first = playerObservation(battle, FORMAT, 'p1', stream, null) as unknown as {
      newLines: string[];
      legalActions: unknown[];
    };
    first.newLines.length = 0;
    first.legalActions.length = 0;
    turn(battle);
    const second = playerObservation(battle, FORMAT, 'p1', stream, null);
    expect(second.legalActions).toEqual(legalActions(battle, 'p1', 'player'));
    expect(stream.handed).toEqual(playerLogOf(battle, 'p1'));
  });

  it('throws StreamRewrittenError when a handed line no longer matches', () => {
    const stream = { handed: [] as string[] };
    playerObservation(battle, FORMAT, 'p1', stream, null);
    stream.handed[0] = 'changed';
    expect(() => playerObservation(battle, FORMAT, 'p1', stream, null)).toThrow(StreamRewrittenError);
  });

  it('throws StreamRewrittenError when more lines were handed than the log holds', () => {
    const stream = { handed: [...playerLogOf(battle, 'p1'), 'extra'] };
    expect(() => playerObservation(battle, FORMAT, 'p1', stream, null)).toThrow(StreamRewrittenError);
  });

  it('throws, naming the side, and hands nothing over when the side has no request', { timeout: 60_000 }, () => {
    for (let i = 0; i < 500 && !statusOf(battle).ended; i += 1) {
      const actions: Record<string, Action> = {};
      for (const side of ['p1', 'p2'] as const) {
        const request = requestOf(battle, side);
        if (request === null || (JSON.parse(request) as { wait?: boolean }).wait) continue;
        const first = legalActions(battle, side, 'player')[0];
        if (first === undefined) throw new Error('no legal action');
        actions[side] = { kind: first.kind, slot: (first as { slot: number }).slot } as Action;
      }
      step(battle, actions);
    }
    expect(statusOf(battle).ended).toBe(true);
    const stream = { handed: [] as string[] };
    const side = (['p1', 'p2'] as const).find((s) => requestOf(battle, s) === null);
    expect(side).toBeDefined();
    expect(() => playerObservation(battle, FORMAT, side!, stream, null)).toThrow(/p[12]/);
    expect(stream.handed).toEqual([]);
  });

  it('carries a refusal through as plain data', () => {
    const refused = { action: { kind: 'move', slot: 2 } as const, reason: 'no' };
    const o = playerObservation(battle, FORMAT, 'p2', { handed: [] }, refused);
    expect(o.refused).toEqual(refused);
    expect(o.refused).not.toBe(refused);
    expect(o.side).toBe('p2');
  });
});
