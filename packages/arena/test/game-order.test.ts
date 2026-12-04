import { describe, expect, it, vi } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, PlayerAgent, SideId } from '@battlelens/core';
import { movesFirst, random } from '@battlelens/agents';
import { playGame } from '../src/index.js';
import { gameOptions } from './helpers.js';

const calls: string[] = [];

vi.mock('@battlelens/sim-adapter', async (importOriginal) => {
  const original = await importOriginal<typeof import('@battlelens/sim-adapter')>();
  return {
    ...original,
    choose: (battle: Parameters<typeof original.choose>[0], side: SideId, action: Action): void => {
      // p2 still has to act when p1 is submitted: p2 must have been asked already at this point.
      const p2Pending = side === 'p1' && original.legalActions(battle, 'p2', 'player').length > 0;
      if (p2Pending && calls.lastIndexOf('ask:p2') < calls.lastIndexOf('ask:p1')) {
        calls.push('submitted-p1-before-asking-p2');
      }
      calls.push(`choose:${side}`);
      original.choose(battle, side, action);
    },
  };
});

function recorder(inner: PlayerAgent): PlayerAgent {
  return {
    kind: 'player',
    info: inner.info,
    start(game) {
      const decide = inner.start(game);
      return (obs): Action => {
        calls.push(`ask:${game.side}`);
        return decide(obs);
      };
    },
  };
}

describe('playGame order', () => {
  it('asks every side that has to act before it submits anything', () => {
    calls.length = 0;
    playGame(gameOptions(toFormatId('gen9randombattle'), 2, { p1: recorder(random), p2: recorder(movesFirst) }));
    expect(calls).not.toContain('submitted-p1-before-asking-p2');
    // One segment per decision point: a new one starts at an ask that follows a choose.
    const segments: string[][] = [];
    calls.forEach((call, i) => {
      if (i === 0 || (call.startsWith('ask:') && calls[i - 1]!.startsWith('choose:'))) segments.push([]);
      segments.at(-1)!.push(call);
    });
    // All asks, then all chooses, for the same sides, p1 before p2.
    for (const segment of segments) {
      expect(segment.join(',') + ',').toMatch(/^(ask:p1,)?(ask:p2,)?(choose:p1,)?(choose:p2,)?$/);
      const asked = segment.filter((c) => c.startsWith('ask:')).map((c) => c.slice(4));
      const chosen = segment.filter((c) => c.startsWith('choose:')).map((c) => c.slice(7));
      expect(chosen).toEqual(asked);
    }
    expect(segments.some((s) => s.join(',') === 'ask:p1,ask:p2,choose:p1,choose:p2')).toBe(true);
  });
});
