import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, PlayerAgent } from '@battlelens/core';
import { movesFirst, random } from '@battlelens/agents';
import { choose, create, logOf, statusOf } from '@battlelens/sim-adapter';
import { choiceToAction, logHashOf, playGame, replayGame } from '../src/index.js';
import type { GameEvent, GameRecord } from '../src/index.js';
import { FOUR_FORMATS, gameOptions, fixedTeam, set, team } from './helpers.js';

const RANDOM = FOUR_FORMATS[0]!;
const AGENTS = { p1: random, p2: movesFirst };
const AG = toFormatId('gen9nationaldexag');

/** The Arena Trap game of refusals.test.ts: p1's first switch is refused, then it plays on. */
function trapRecord(): GameRecord {
  const pikachu = set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']);
  const dugtrio = set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake']);
  const blissey = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss']);
  let p1Calls = 0;
  const p1: PlayerAgent = {
    kind: 'player',
    info: { id: 'scripted', version: '1', settings: {}, datasets: [] },
    start() {
      return (o): Action => {
        const preview = o.legalActions.find((a) => a.kind === 'default');
        if (preview !== undefined) return preview;
        p1Calls += 1;
        if (p1Calls === 1) {
          const flagged = o.legalActions.find((a) => a.kind === 'switch' && a.possiblyIllegal === true);
          if (flagged === undefined) throw new Error('no flagged switch is listed');
          return flagged;
        }
        return o.legalActions[0]!;
      };
    },
  };
  const p2: PlayerAgent = { ...movesFirst, start: (game) => movesFirst.start(game) };
  const options = gameOptions(AG, 0, { p1, p2 });
  return playGame({ ...options, teams: { p1: fixedTeam(team(blissey, pikachu)), p2: fixedTeam(team(dugtrio)) } });
}

const record = playGame(gameOptions(RANDOM, 0, AGENTS));
const trap = trapRecord();

describe('replayGame', () => {
  it('a played record replays, also after a JSON round trip', { timeout: 20_000 }, () => {
    expect(replayGame(record)).toEqual([]);
    expect(replayGame(JSON.parse(JSON.stringify(record)) as GameRecord)).toEqual([]);
  });

  it('a record with a refused event replays', { timeout: 20_000 }, () => {
    expect(trap.events.some((e) => e.outcome === 'refused')).toBe(true);
    expect(replayGame(trap)).toEqual([]);
  });

  it('a compromised record replays up to where it stopped', { timeout: 20_000 }, () => {
    let calls = 0;
    const bad: PlayerAgent = {
      kind: 'player',
      info: random.info,
      start(game) {
        const decide = random.start(game);
        return (obs) => {
          calls += 1;
          return calls === 3 ? ({ kind: 'move', slot: 9 } as never) : decide(obs);
        };
      },
    };
    const compromised = playGame(gameOptions(RANDOM, 0, { p1: bad, p2: random }));
    expect(compromised.compromised).toMatchObject({ reason: 'agent-unlisted-action' });
    expect(replayGame(compromised)).toEqual([]);
  });

  const firstAccepted = (r: GameRecord): number => r.events.findIndex((e) => e.outcome === 'accepted');
  const withEvent = (r: GameRecord, index: number, event: GameEvent): GameRecord => ({
    ...r,
    events: r.events.map((e, i) => (i === index ? event : e)),
  });

  const cases: readonly (readonly [string, (r: GameRecord) => GameRecord, RegExp, () => GameRecord])[] = [
    [
      'a changed winner',
      (r) => ({ ...r, result: { ...r.result, winner: r.result.winner === 'p1' ? 'p2' : 'p1' } }),
      /winner/,
      () => record,
    ],
    ['a changed log hash', (r) => ({ ...r, logHash: '0'.repeat(64) }), /log hash/, () => record],
    ['a changed turn count', (r) => ({ ...r, result: { ...r.result, turns: r.result.turns + 1 } }), /turns/, () => record],
    ['a changed ended', (r) => ({ ...r, result: { ...r.result, ended: !r.result.ended } }), /ended/, () => record],
    [
      'a dropped last event',
      (r) => ({ ...r, events: r.events.slice(0, -1) }),
      /log hash|turns|ended|winner/,
      () => record,
    ],
    [
      'a choice-refused record without its refused last event',
      (r) => {
        const i = r.events.findIndex((e) => e.outcome === 'refused');
        const compromised = { reason: 'choice-refused', side: 'p1', message: 'm', detail: null } as const;
        return { ...r, events: r.events.slice(0, i), compromised };
      },
      /choice-refused/,
      () => trap,
    ],
    [
      'a failed event in a record that is not compromised',
      (r) => {
        const { side, choice } = r.events[0]!;
        return withEvent(r, 0, { side, choice, outcome: 'failed', message: 'x' });
      },
      /failed/,
      () => record,
    ],
    [
      'a refused event recorded as accepted',
      (r) => {
        const i = r.events.findIndex((e) => e.outcome === 'refused');
        const { side, choice } = r.events[i]!;
        return withEvent(r, i, { side, choice, outcome: 'accepted' });
      },
      /refused/,
      () => trap,
    ],
    [
      'an accepted event recorded as refused',
      (r) => {
        const i = firstAccepted(r);
        const { side, choice } = r.events[i]!;
        return withEvent(r, i, { side, choice, outcome: 'refused', reason: 'made up' });
      },
      /accepted/,
      () => record,
    ],
  ];
  it.each(cases)('reports %s', { timeout: 20_000 }, (_name, change, pattern, base) => {
    const problems = replayGame(change(base()));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(pattern);
  });

  describe('a failed event', () => {
    function failedRecord(): { good: GameRecord; message: string } {
      const e0 = record.events[0]!;
      const battle = create({
        format: record.format,
        seed: record.seed,
        teams: { p1: record.teams.p1.packed, p2: record.teams.p2.packed },
      });
      choose(battle, e0.side, choiceToAction(e0.choice));
      let message = '';
      try {
        choose(battle, e0.side, choiceToAction(e0.choice));
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      const good: GameRecord = {
        ...record,
        events: [e0, { side: e0.side, choice: e0.choice, outcome: 'failed', message }],
        result: { ended: false, winner: null, turns: statusOf(battle).turn },
        logHash: logHashOf(logOf(battle)),
        compromised: { reason: 'simulator-error', side: e0.side, message, detail: null },
      };
      return { good, message };
    }

    it('that happens again replays', { timeout: 20_000 }, () => {
      expect(replayGame(failedRecord().good)).toEqual([]);
    });

    it('with another message is reported', { timeout: 20_000 }, () => {
      const { good } = failedRecord();
      const e0 = good.events[0]!;
      const problems = replayGame({
        ...good,
        events: [e0, { side: e0.side, choice: e0.choice, outcome: 'failed', message: 'other' }],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/failed/);
    });
  });

  it('a refusal with another reason is reported', { timeout: 20_000 }, () => {
    const i = trap.events.findIndex((e) => e.outcome === 'refused');
    const { side, choice } = trap.events[i]!;
    const problems = replayGame(withEvent(trap, i, { side, choice, outcome: 'refused', reason: 'other' }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/refused \(other\).*refused \(.*trapped/);
  });

  it('a choice text that is not a choice is one problem and replay stops', { timeout: 20_000 }, () => {
    const { side } = record.events[0]!;
    const problems = replayGame(withEvent(record, 0, { side, choice: 'nonsense', outcome: 'accepted' }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/nonsense/);
  });
});
