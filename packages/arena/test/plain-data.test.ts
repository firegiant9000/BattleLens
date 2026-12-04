import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { LegalAction, PlayerAgent, PlayerObservation } from '@battlelens/core';
import { random } from '@battlelens/agents';
import { tierSize } from '@battlelens/testkit';
import { playGame } from '../src/index.js';
import { FOUR_FORMATS, gameOptions } from './helpers.js';

const RANDOM = toFormatId('gen9randombattle');

/** Wraps an agent and records every observation that breaks the contract: wrong arity, wrong keys, not plain data. */
function inspecting(inner: PlayerAgent, problems: string[]): PlayerAgent {
  return {
    ...inner,
    start: (game) => {
      const decide = inner.start(game);
      return function (...args: [PlayerObservation]) {
        const o = args[0];
        if (args.length !== 1) problems.push(`called with ${args.length} arguments`);
        if (Object.keys(o).sort().join() !== 'format,legalActions,newLines,refused,request,side') {
          problems.push(`keys: ${Object.keys(o)}`);
        }
        // toStrictEqual sees undefined-valued keys, class instances, Dates and NaN (which JSON turns into null) at every depth.
        try {
          expect(o).toStrictEqual(JSON.parse(JSON.stringify(o)));
        } catch {
          problems.push('not plain data');
        }
        return decide(o);
      };
    },
  };
}

/** Wraps an agent so that, after it decides, it damages the observation it was handed. */
function wrecking(inner: PlayerAgent): PlayerAgent {
  return {
    ...inner,
    start: (game) => {
      const decide = inner.start(game);
      return (o: PlayerObservation) => {
        const action = decide(o);
        (o.legalActions as LegalAction[]).length = 0;
        (o.newLines as string[]).push('|wrecked|');
        return action;
      };
    },
  };
}

describe('plain data', () => {
  it.each(FOUR_FORMATS)('%s: every observation is plain data with the six fields', (format) => {
    const problems: string[] = [];
    const games = tierSize({ smoke: 3, full: 20 });
    for (let game = 0; game < games; game++) {
      const record = playGame(
        gameOptions(format, game, { p1: inspecting(random, problems), p2: inspecting(random, problems) }),
      );
      expect(record.compromised).toBeNull();
    }
    expect(problems).toEqual([]);
  }, 10_000);

  it('an agent that wrecks its observation does not change the game', () => {
    const plain = playGame(gameOptions(RANDOM, 0, { p1: random, p2: random }));
    const wrecked = playGame(gameOptions(RANDOM, 0, { p1: wrecking(random), p2: wrecking(random) }));
    expect(wrecked).toStrictEqual(plain);
  });
});
