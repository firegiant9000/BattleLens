// S1-06: `choose` submits one side's choice at a time and runs the turn once every side that has to
// act has chosen. The builders are those of packages/testkit/test/legal-actions.test.ts.
import { describe, expect, it } from 'vitest';
import { IllegalChoiceError, SIDE_IDS, SimulatorError, actionToChoice, toFormatId, toSeed } from '@battlelens/core';
import type { Action, SideId } from '@battlelens/core';
import {
  choose,
  create,
  generateTeam,
  importTeam,
  legalActions,
  logOf,
  requestOf,
  statusOf,
  step,
} from '../src/index.js';
import type { SimBattle } from '../src/index.js';

const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');

const DEFAULT: Action = { kind: 'default' };
const MOVE_1: Action = { kind: 'move', slot: 1 };
const MOVE_2: Action = { kind: 'move', slot: 2 };

function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}

function team(...sets: string[]): string {
  return importTeam(sets.join('\n\n'));
}

const PIKACHU = set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']);
const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']);
const CATERPIE = set('Caterpie', ['Ability: Shield Dust', 'Level: 1'], ['Tackle']);

/** A National Dex AG battle taken through team preview to the first move request. */
function started(p1: string, p2: string): SimBattle {
  const battle = create({ format: ND_AG, seed: toSeed([1, 2, 3, 4]), teams: { p1, p2 } });
  step(battle, { p1: DEFAULT, p2: DEFAULT });
  return battle;
}

// The simulator writes the wall-clock second into its log as "|t:|<seconds>" lines, so two battles
// played across a second boundary differ in those lines alone; they are left out of the comparison.
const stable = (battle: SimBattle): string[] => logOf(battle).filter((line) => !line.startsWith('|t:|'));

describe('choose', () => {
  it('runs the turn only when both sides have chosen', () => {
    const battle = started(team(PIKACHU), team(BLISSEY));
    const before = logOf(battle).length;
    choose(battle, 'p1', MOVE_1);
    expect(statusOf(battle).turn).toBe(1);
    expect(logOf(battle).length).toBe(before);
    choose(battle, 'p2', MOVE_1);
    expect(statusOf(battle).turn).toBe(2);
  });

  it('a second choice from a side that has chosen is a SimulatorError', () => {
    const battle = started(team(PIKACHU), team(BLISSEY));
    choose(battle, 'p1', MOVE_1);
    expect(() => choose(battle, 'p1', MOVE_2)).toThrow(SimulatorError);
    choose(battle, 'p2', MOVE_1);
    expect(logOf(battle).join('\n')).toContain('|move|p1a: Pikachu|Thunderbolt');
  });

  it('a choice for a waiting side is a SimulatorError', () => {
    // Pikachu knocks out the level 1 Caterpie; p2 must switch while p1 waits.
    const battle = started(team(PIKACHU), team(CATERPIE, BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([]);
    expect(() => choose(battle, 'p1', MOVE_1)).toThrow(SimulatorError);
    choose(battle, 'p2', { kind: 'switch', slot: 2 });
    expect(statusOf(battle).turn).toBe(2);
  });

  it('a choice after the battle has ended is a SimulatorError', () => {
    const battle = started(team(PIKACHU), team(CATERPIE));
    step(battle, { p1: MOVE_1, p2: MOVE_1 });
    expect(statusOf(battle).ended).toBe(true);
    expect(() => choose(battle, 'p1', MOVE_1)).toThrow(SimulatorError);
    expect(() => choose(battle, 'p2', MOVE_1)).toThrow(SimulatorError);
  });

  it('Arena Trap: the refusal updates the request, the other choice stands, a new choice runs the turn', () => {
    // Blissey leads: Dugtrio's Earthquake knocks out Pikachu, which would make p1 switch and stop the turn counter.
    const battle = started(team(BLISSEY, PIKACHU), team(set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake'])));
    expect(legalActions(battle, 'p1', 'player')).toContainEqual({ kind: 'switch', slot: 2, possiblyIllegal: true });
    choose(battle, 'p2', MOVE_1);
    expect(() => choose(battle, 'p1', { kind: 'switch', slot: 2 })).toThrow(/trapped/);
    const active = JSON.parse(requestOf(battle, 'p1') as string).active[0];
    expect(active.trapped).toBe(true);
    expect(active.maybeTrapped).toBeUndefined();
    expect(legalActions(battle, 'p1', 'player').some((a) => a.kind === 'switch')).toBe(false);
    choose(battle, 'p1', MOVE_1);
    expect(statusOf(battle).turn).toBe(2);
  });

  it('Imprison: the refused move is marked disabled in the request', () => {
    const battle = started(team(set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss'])), team(BLISSEY));
    step(battle, { p1: MOVE_1, p2: MOVE_2 });
    expect(() => choose(battle, 'p2', MOVE_1)).toThrow(/disabled/);
    expect(JSON.parse(requestOf(battle, 'p2') as string).active[0].moves[0].disabled).toBe(true);
    expect(legalActions(battle, 'p2', 'player').map(actionToChoice)).not.toContain('move 1');
  });

  it('a dropped modifier is an IllegalChoiceError', () => {
    const skarmory = team(set('Skarmory', ['Ability: Keen Eye'], ['Roost']));
    const dragonite = team(set('Dragonite', ['Ability: Inner Focus', 'Tera Type: Dragon'], ['Outrage', 'Roost']));
    const battle = started(skarmory, dragonite);
    step(battle, { p1: MOVE_1, p2: MOVE_1 }); // Roost; Outrage, which locks Dragonite in
    // One call only: the simulator records the plain move, so a second call is "already chosen".
    let thrown: unknown;
    try {
      choose(battle, 'p2', { kind: 'move', slot: 1, modifier: 'terastallize' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IllegalChoiceError);
    expect((thrown as Error).message).toMatch(/dropped "terastallize"/);
    expect(() => choose(battle, 'p2', MOVE_1)).toThrow(SimulatorError);
  });

  it('three seeded gen9randombattle games log the same with choose as with step', { timeout: 60_000 }, () => {
    for (const game of [0, 1, 2]) {
      const teams = {
        p1: generateTeam(RANDOM, toSeed([game + 1, 11, 12, 13])),
        p2: generateTeam(RANDOM, toSeed([game + 1, 21, 22, 23])),
      };
      const seed = toSeed([game + 5, 6, 7, 8]);
      const byStep = create({ format: RANDOM, seed, teams });
      const byChoose = create({ format: RANDOM, seed, teams });
      let state = game + 1;
      const next = (): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
      };
      for (let i = 0; i < 80 && !statusOf(byStep).ended; i++) {
        const actions: Partial<Record<SideId, Action>> = {};
        for (const side of SIDE_IDS) {
          const legal = legalActions(byStep, side, 'omniscient');
          const pick = legal[Math.floor(next() * legal.length)];
          if (pick) actions[side] = pick;
        }
        step(byStep, actions);
        for (const side of SIDE_IDS) {
          const action = actions[side];
          if (action) choose(byChoose, side, action);
        }
        expect(stable(byChoose)).toEqual(stable(byStep));
      }
      expect(stable(byChoose)).toEqual(stable(byStep));
      expect(statusOf(byChoose)).toEqual(statusOf(byStep));
    }
  });
});
