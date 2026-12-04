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
    // p2 was asked once at the first decision point, not again for p1's refusal.
    expect(p2.observations[0]!.newLines).not.toEqual([]);
    expect(p2.observations[1]!.newLines).not.toEqual([]);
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

  it('a refused action still listed after the refusal is not played on', () => {
    // An agent that keeps choosing a flagged switch is refused; the trapped list drops it, so it is asked again
    // with an unflagged list. Here the refusal is for an unflagged, unlisted choice: that must throw.
    const p1 = scripted(() => ({ kind: 'switch', slot: 2 }));
    const p2 = scripted((o) => o.legalActions[0]!);
    expect(() => play(team(SEISMIC_BLISSEY, PIKACHU), team(DUGTRIO_TRAP), p1, p2)).toThrow(/flagged|possiblyIllegal|listed/);
  });
});
