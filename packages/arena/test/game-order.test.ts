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
    for (let i = 0; i + 1 < calls.length; i++) {
      expect(`${calls[i]} ${calls[i + 1]}`).not.toBe('choose:p1 ask:p2');
    }
    expect(calls.join(',')).toContain('ask:p1,ask:p2,choose:p1,choose:p2');
  });
});
