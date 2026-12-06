import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, LegalAction, PlayerAgent, PlayerObservation } from '@battlelens/core';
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

/** The Imprison game of refusals.test.ts: p2's second decision picks the move Imprison disabled, is refused, then plays on. */
function imprisonRecord(): GameRecord {
  const mew = set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss']);
  const blissey = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Splash']);
  const agent = (pick: (o: PlayerObservation, calls: number) => LegalAction): PlayerAgent => {
    return {
      kind: 'player',
      info: { id: 'scripted', version: '1', settings: {}, datasets: [] },
      start() {
        let calls = 0;
        return (o): Action => {
          const preview = o.legalActions.find((a) => a.kind === 'default');
          if (preview !== undefined) return preview;
          const action = pick(o, calls);
          calls += 1;
          return action;
        };
      },
    };
  };
  const p1 = agent((o) => o.legalActions[0]!);
  const p2 = agent((o, calls) =>
    calls === 1 ? o.legalActions.find((a) => a.kind === 'move' && a.slot === 1)! : o.legalActions.at(-1)!,
  );
  const options = gameOptions(AG, 0, { p1, p2 });
  return playGame({ ...options, teams: { p1: fixedTeam(team(mew)), p2: fixedTeam(team(blissey)) } });
}

const record = playGame(gameOptions(RANDOM, 0, AGENTS));
const trap = trapRecord();
const imprison = imprisonRecord();

/** The first agent-unlisted-action game: p1 answers its third decision with an action that is not listed. */
function unlistedRecord(): GameRecord {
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
  return playGame(gameOptions(RANDOM, 0, { p1: bad, p2: random }));
}
const unlisted = unlistedRecord();

describe('replayGame', () => {
  it('a played record replays, also after a JSON round trip', { timeout: 20_000 }, () => {
    expect(replayGame(record)).toEqual([]);
    expect(replayGame(JSON.parse(JSON.stringify(record)) as GameRecord)).toEqual([]);
  });

  it('a record with a refused event replays', { timeout: 20_000 }, () => {
    expect(trap.events.some((e) => e.outcome === 'refused')).toBe(true);
    expect(replayGame(trap)).toEqual([]);
  });

  it('a record with an Imprison refused event replays', { timeout: 20_000 }, () => {
    expect(imprison.compromised).toBeNull();
    expect(imprison.events.filter((e) => e.outcome === 'refused')).toHaveLength(1);
    expect(replayGame(imprison)).toEqual([]);
  });

  it('a compromised record replays up to where it stopped', { timeout: 20_000 }, () => {
    expect(unlisted.compromised).toMatchObject({ reason: 'agent-unlisted-action' });
    expect(replayGame(unlisted)).toEqual([]);
  });

  it('a non-compromised record whose replayed battle has not ended is reported', { timeout: 20_000 }, () => {
    const problems = replayGame({ ...unlisted, compromised: null });
    expect(problems.join('\n')).toMatch(/not compromised but the replayed battle has not ended/);
  });

  it('a compromised record whose replayed battle has ended is reported', { timeout: 20_000 }, () => {
    const compromised = { reason: 'agent-error', side: 'p1', message: 'm', detail: null } as const;
    const result = { ended: false, winner: null, turns: record.result.turns };
    const problems = replayGame({ ...record, compromised, result });
    expect(problems.join('\n')).toMatch(/compromised but the replayed battle has ended/);
  });

  it('an outcome that is not accepted, refused or failed is one problem and replay stops', { timeout: 20_000 }, () => {
    for (const outcome of ['Accepted', undefined]) {
      const e0 = record.events[0]!;
      const bad = { ...e0, outcome } as unknown as GameEvent;
      const problems = replayGame({ ...record, events: [bad, ...record.events.slice(1)] });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/event 0.*outcome/);
    }
  });

  it('a format that is not registered throws', () => {
    expect(() => replayGame({ ...record, format: toFormatId('gen1ou') })).toThrow();
  });

  it('a choice-refused record whose last refused event is the other side\'s is reported', { timeout: 20_000 }, () => {
    const i = trap.events.findIndex((e) => e.outcome === 'refused');
    const compromised = { reason: 'choice-refused', side: 'p2', message: 'm', detail: null } as const;
    const problems = replayGame({ ...trap, events: trap.events.slice(0, i + 1), compromised });
    expect(problems.join('\n')).toMatch(/choice-refused for p2/);
  });

  describe('a refused event', () => {
    const refusedAt = (): number => trap.events.findIndex((e) => e.outcome === 'refused');

    it('followed by an event of the other side is reported', { timeout: 20_000 }, () => {
      const i = refusedAt();
      const side = trap.events[i]!.side;
      const other = trap.events.find((e) => e.side !== side)!;
      const events = [...trap.events.slice(0, i + 1), other, ...trap.events.slice(i + 1)];
      const problems = replayGame({ ...trap, events });
      expect(problems.join('\n')).toContain(`event ${i} is refused but is not followed by an event of ${side}`);
    });

    it('repeated before its side has a choice accepted is reported', { timeout: 20_000 }, () => {
      const i = refusedAt();
      const events = [...trap.events.slice(0, i + 1), trap.events[i]!, ...trap.events.slice(i + 1)];
      const problems = replayGame({ ...trap, events });
      expect(problems.join('\n')).toMatch(new RegExp(`event ${i + 1} .* is refused again before any choice`));
    });

    // Shapes playGame can produce; replay reports the simulator's disagreement, but neither structural rule fires.
    const structural = /is refused but is not followed|is refused again before any choice/;

    it('the same choice refused again after its side had a choice accepted is not a structural problem', { timeout: 20_000 }, () => {
      const i = refusedAt();
      const side = trap.events[i]!.side;
      const accepted = trap.events.findIndex((e, index) => index > i && e.side === side && e.outcome === 'accepted');
      const later = trap.events.findIndex((e, index) => index > accepted && e.side === side);
      expect(accepted).toBeGreaterThan(i);
      expect(later).toBeGreaterThan(accepted);
      const events = [...trap.events.slice(0, later), trap.events[i]!, ...trap.events.slice(later)];
      expect(replayGame({ ...trap, events }).join('\n')).not.toMatch(structural);
    });

    it('two different choices refused in a row for one side are not a structural problem', { timeout: 20_000 }, () => {
      const i = refusedAt();
      const second = { ...trap.events[i]!, choice: `${trap.events[i]!.choice} other` } as GameEvent;
      const events = [...trap.events.slice(0, i + 1), second, ...trap.events.slice(i + 1)];
      expect(replayGame({ ...trap, events }).join('\n')).not.toMatch(structural);
    });

    it('removed from a record cannot be detected: a refusal leaves nothing in the log', { timeout: 20_000 }, () => {
      const i = refusedAt();
      const events = trap.events.filter((_, index) => index !== i);
      expect(replayGame({ ...trap, events })).toEqual([]);
    });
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

    it('that is not the last event is reported by the structural check alone', { timeout: 20_000 }, () => {
      const { good } = failedRecord();
      // The same failure twice: both replay as recorded, so only the structure is wrong.
      const problems = replayGame({ ...good, events: [good.events[0]!, good.events[1]!, good.events[1]!] });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/event 1 is failed but is not the last event/);
    });

    it('with another message is reported',{ timeout: 20_000 }, () => {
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
