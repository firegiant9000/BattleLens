import { beforeEach, describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action } from '@battlelens/core';
import {
  create,
  generateTeam,
  legalActions,
  playerLogOf,
  requestOf,
  statusOf,
  step,
  truthOf,
} from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import { StreamRewrittenError, oracleObservation } from '../src/index.js';
import { set, team } from './helpers.js';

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

describe('oracleObservation', () => {
  let battle: SimBattle;
  beforeEach(() => {
    battle = newBattle();
  });

  it('holds exactly the six fields, as plain data, with omniscient actions and the truth', () => {
    const o = oracleObservation(battle, FORMAT, 'p1', { handed: [] });
    expect(Object.keys(o).sort()).toEqual(['format', 'legalActions', 'newLines', 'request', 'side', 'truth']);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(o.format).toBe(FORMAT);
    expect(o.side).toBe('p1');
    expect(o.request).toBe(requestOf(battle, 'p1'));
    expect(o.legalActions).toEqual(legalActions(battle, 'p1', 'omniscient'));
    expect(o.newLines).toEqual(playerLogOf(battle, 'p1'));
    expect(o.truth).toEqual(JSON.parse(JSON.stringify(truthOf(battle))));
  });

  it('hands each line over once', () => {
    const stream = { handed: [] as string[] };
    const first = oracleObservation(battle, FORMAT, 'p1', stream);
    expect(first.newLines.length).toBeGreaterThan(0);
    const before = playerLogOf(battle, 'p1').length;
    turn(battle);
    const second = oracleObservation(battle, FORMAT, 'p1', stream);
    expect(second.newLines).toEqual(playerLogOf(battle, 'p1').slice(before));
    expect(second.newLines.length).toBeGreaterThan(0);
    expect(stream.handed).toEqual(playerLogOf(battle, 'p1'));
    expect(oracleObservation(battle, FORMAT, 'p1', stream).newLines).toEqual([]);
  });

  it('is not changed by what an agent does to an earlier observation', () => {
    const stream = { handed: [] as string[] };
    const first = oracleObservation(battle, FORMAT, 'p1', stream) as unknown as {
      newLines: string[];
      legalActions: unknown[];
      truth: object;
    };
    first.newLines.length = 0;
    first.legalActions.length = 0;
    for (const key of Object.keys(first.truth)) delete (first.truth as Record<string, unknown>)[key];
    turn(battle);
    const second = oracleObservation(battle, FORMAT, 'p1', stream);
    expect(second.legalActions).toEqual(legalActions(battle, 'p1', 'omniscient'));
    expect(second.truth).toEqual(JSON.parse(JSON.stringify(truthOf(battle))));
    expect(stream.handed).toEqual(playerLogOf(battle, 'p1'));
  });

  it('lists legal actions omniscient, not as the player view would', () => {
    const trapped = create({
      format: toFormatId('gen9nationaldexag'),
      seed: toSeed([5, 6, 7, 8]),
      teams: {
        p1: team(
          set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']),
          set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']),
        ),
        p2: team(set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake'])),
      },
    });
    step(trapped, { p1: { kind: 'default' }, p2: { kind: 'default' } });
    const o = oracleObservation(trapped, toFormatId('gen9nationaldexag'), 'p1', { handed: [] });
    expect(o.legalActions.filter((a) => a.kind === 'switch')).toEqual([]);
    expect(o.legalActions).toEqual(legalActions(trapped, 'p1', 'omniscient'));
    expect(o.legalActions).not.toEqual(legalActions(trapped, 'p1', 'player'));
    expect(legalActions(trapped, 'p1', 'player')).toContainEqual({ kind: 'switch', slot: 2, possiblyIllegal: true });
  });

  it('throws StreamRewrittenError when a handed line no longer matches', () => {
    const stream = { handed: [] as string[] };
    oracleObservation(battle, FORMAT, 'p1', stream);
    stream.handed[0] = 'changed';
    expect(() => oracleObservation(battle, FORMAT, 'p1', stream)).toThrow(StreamRewrittenError);
  });

  it('throws StreamRewrittenError when more lines were handed than the log holds', () => {
    const stream = { handed: [...playerLogOf(battle, 'p1'), 'extra'] };
    expect(() => oracleObservation(battle, FORMAT, 'p1', stream)).toThrow(StreamRewrittenError);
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
    expect(() => oracleObservation(battle, FORMAT, side!, stream)).toThrow(/p[12]/);
    expect(stream.handed).toEqual([]);
  });
});
