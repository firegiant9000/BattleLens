import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, LegalAction, PlayerAgent, PlayerObservation } from '@battlelens/core';
import { playGame } from '../src/index.js';
import { fixedTeam, gameOptions, set, team } from './helpers.js';

const AG = toFormatId('gen9nationaldexag');

const PIKACHU = set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']);
const DUGTRIO_TRAP = set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake']);
const SEISMIC_BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss']);

interface Scripted extends PlayerAgent {
  readonly observations: PlayerObservation[];
}

function scripted(pick: (o: PlayerObservation, calls: number) => LegalAction): Scripted {
  const observations: PlayerObservation[] = [];
  return {
    kind: 'player',
    info: { id: 'scripted', version: '1', settings: {}, datasets: [] },
    observations,
    start() {
      return (o): Action => {
        // Team preview lists only `default`; it is answered and does not count as a decision.
        const preview = o.legalActions.find((a) => a.kind === 'default');
        if (preview !== undefined) return preview;
        const action = pick(o, observations.length);
        observations.push(o);
        return action;
      };
    },
  };
}

const flaggedSwitch = (o: PlayerObservation): LegalAction => {
  const found = o.legalActions.find((a) => a.kind === 'switch' && a.possiblyIllegal === true);
  if (found === undefined) throw new Error('no flagged switch is listed');
  return found;
};

function play(p1Team: string, p2Team: string, p1: Scripted, p2: Scripted) {
  const options = gameOptions(AG, 0, { p1, p2 });
  return playGame({ ...options, teams: { p1: fixedTeam(p1Team), p2: fixedTeam(p2Team) } });
}

describe('ordinary refusals', () => {
  it('Arena Trap: the switch is refused, the agent is asked again with the updated request, the game goes on', { timeout: 20_000 }, () => {
    const p1 = scripted((o, calls) => (calls === 0 ? flaggedSwitch(o) : o.legalActions[0]!));
    const p2 = scripted((o) => o.legalActions[0]!);
    const record = play(team(SEISMIC_BLISSEY, PIKACHU), team(DUGTRIO_TRAP), p1, p2);
    expect(record.compromised).toBeNull();
    expect(record.result.ended).toBe(true);
    const i = record.events.findIndex((e) => e.outcome === 'refused');
    expect(record.events[i]).toMatchObject({ side: 'p1', choice: 'switch 2', reason: expect.stringMatching(/trapped/) });
    expect(record.events[i + 1]).toMatchObject({ side: 'p1', outcome: 'accepted' });
    expect(record.events.filter((e) => e.outcome === 'refused')).toHaveLength(1);
    const again = p1.observations.find((o) => o.refused !== null)!;
    expect(again.refused).toEqual({ action: { kind: 'switch', slot: 2 }, reason: expect.stringMatching(/trapped/) });
    expect(again.newLines).toEqual([]);
    expect(JSON.parse(again.request).active[0].trapped).toBe(true);
    expect(again.legalActions.some((a) => a.kind === 'switch')).toBe(false);
    expect(p2.observations.every((o) => o.refused === null)).toBe(true);
    // p2 was asked exactly once per submission it made (the team preview answer is not counted by `scripted`),
    // so p1's refusal did not make it be asked again.
    const p2Accepted = record.events.filter((e) => e.side === 'p2' && e.outcome === 'accepted').length;
    expect(p2.observations).toHaveLength(p2Accepted - 1);
  });

  it('Imprison: the disabled move is refused once and the game goes on', { timeout: 20_000 }, () => {
    const mew = set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss']);
    const blissey = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Splash']);
    const p1 = scripted((o) => o.legalActions[0]!);
    // Decision 0: the last listed action. Decision 1: the flagged move 1, which Imprison disables.
    const p2 = scripted((o, calls) =>
      calls === 1 ? o.legalActions.find((a) => a.kind === 'move' && a.slot === 1)! : o.legalActions.at(-1)!,
    );
    const record = play(team(mew), team(blissey), p1, p2);
    expect(record.compromised).toBeNull();
    expect(record.result.ended).toBe(true);
    const refused = record.events.filter((e) => e.outcome === 'refused');
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ side: 'p2', choice: 'move 1', reason: expect.stringMatching(/disabled/) });
    expect(p2.observations.filter((o) => o.refused !== null)).toHaveLength(1);
    expect(record.events[record.events.findIndex((e) => e.outcome === 'refused') + 1]).toMatchObject({
      side: 'p2',
      outcome: 'accepted',
    });
    const again = p2.observations.find((o) => o.refused !== null)!;
    expect(again.refused).toEqual({ action: { kind: 'move', slot: 1 }, reason: expect.stringMatching(/disabled/) });
    expect(again.newLines).toEqual([]);
    const move1 = JSON.parse(again.request).active[0].moves[0];
    expect(move1.disabled).toBe(true);
    expect(again.legalActions.some((a) => a.kind === 'move' && a.slot === 1)).toBe(false);
    expect(p1.observations.every((o) => o.refused === null)).toBe(true);
  });

  it('both sides refused at one decision point: p1 is settled first, then p2', { timeout: 20_000 }, () => {
    const side = team(DUGTRIO_TRAP, SEISMIC_BLISSEY);
    const p1 = scripted((o, calls) => (calls === 0 ? flaggedSwitch(o) : o.legalActions[0]!));
    const p2 = scripted((o, calls) => (calls === 0 ? flaggedSwitch(o) : o.legalActions[0]!));
    const record = play(side, side, p1, p2);
    expect(record.compromised).toBeNull();
    expect(record.result.ended).toBe(true);
    // The first two events are the team preview answers.
    const first = record.events.findIndex((e) => e.outcome === 'refused');
    expect(first).toBe(2);
    expect(record.events.slice(first, first + 4)).toMatchObject([
      { side: 'p1', outcome: 'refused' },
      { side: 'p1', outcome: 'accepted' },
      { side: 'p2', outcome: 'refused' },
      { side: 'p2', outcome: 'accepted' },
    ]);
  });

  it('an agent that re-picks the action the refusal took off the list compromises the game', () => {
    // The re-asked agent answers with the switch the refusal took off its list: not listed, nothing submitted.
    // (The `choice-refused` branches are tested in S1-15 by mocking `choose` and `legalActions`.)
    const p1 = scripted(() => ({ kind: 'switch', slot: 2 }));
    const p2 = scripted((o) => o.legalActions[0]!);
    const record = play(team(SEISMIC_BLISSEY, PIKACHU), team(DUGTRIO_TRAP), p1, p2);
    expect(record.compromised).toMatchObject({
      reason: 'agent-unlisted-action',
      side: 'p1',
      detail: '{"kind":"switch","slot":2}',
    });
    expect(record.events.filter((e) => e.outcome === 'refused')).toHaveLength(1);
    expect(record.result).toEqual({ ended: false, winner: null, turns: expect.any(Number) });
  });

  it('an agent that strips the flags and empties its observation list still gets the ordinary re-ask', { timeout: 20_000 }, () => {
    const p1 = scripted((o, calls) => {
      if (calls !== 0) return o.legalActions[0]!;
      const pick: LegalAction = { kind: 'switch', slot: 2 };
      for (const a of o.legalActions as LegalAction[]) delete (a as { possiblyIllegal?: true }).possiblyIllegal;
      (o.legalActions as LegalAction[]).length = 0;
      return pick;
    });
    const p2 = scripted((o) => o.legalActions[0]!);
    const record = play(team(SEISMIC_BLISSEY, PIKACHU), team(DUGTRIO_TRAP), p1, p2);
    expect(record.compromised).toBeNull();
    expect(record.result.ended).toBe(true);
    expect(record.events.filter((e) => e.outcome === 'refused')).toHaveLength(1);
    expect(p1.observations.filter((o) => o.refused !== null)).toHaveLength(1);
  });
});
