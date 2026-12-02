import ps from 'pokemon-showdown';
import type { Battle } from 'pokemon-showdown';
import { IllegalChoiceError, SIDE_IDS, SimulatorError, actionToChoice } from '@battlelens/core';
import type { Action, FormatId, Seed, SideId } from '@battlelens/core';
import { pendingRequest } from './actions.js';
import { requireFormat, simulate, toSimSeed, unwrap, wrap } from './handle.js';
import type { SimBattle } from './handle.js';
import { requireTeam } from './teams.js';

export interface CreateOptions {
  readonly format: FormatId;
  readonly seed: Seed;
  /** Packed teams. They are not validated against the format; use `validateTeam` for that. */
  readonly teams: Readonly<Record<SideId, string>>;
}

const PLAYER_NAMES: Readonly<Record<SideId, string>> = { p1: 'P1', p2: 'P2' };

/**
 * Starts a singles battle. A format with team preview starts there (turn 0); Random Battle formats
 * start at turn 1.
 */
export function create(options: CreateOptions): SimBattle {
  const format = requireFormat(options.format);
  if (format.gameType !== 'singles') {
    throw new SimulatorError(`format ${format.id} is ${format.gameType}; only singles is handled`);
  }
  const seed = toSimSeed(options.seed);
  // Without a usable team the simulator would generate one itself, from a seed it picks.
  for (const side of SIDE_IDS) requireTeam(options.teams[side], `the ${side} team`);
  return simulate(`creating a ${format.id} battle`, () => {
    const battle = new ps.Battle({ formatid: format.id, seed });
    for (const side of SIDE_IDS) battle.setPlayer(side, { name: PLAYER_NAMES[side], team: options.teams[side] });
    return wrap(battle);
  });
}

/** The whole battle as text. This is the only form in which a battle leaves the package. */
export function snapshot(battle: SimBattle): string {
  return simulate('taking a snapshot', () => JSON.stringify(unwrap(battle).toJSON()));
}

/**
 * Builds an independent battle from a snapshot string. A parsed object is refused: the simulator
 * would adopt its `log` array, and every battle restored from that object would then share one log.
 */
export function restore(text: string): SimBattle {
  if (typeof text !== 'string') {
    throw new TypeError('restore takes the string that snapshot returned, never a parsed object');
  }
  return simulate('restoring a snapshot', () => wrap(ps.Battle.fromJSON(text)));
}

export type StepActions = { readonly [S in SideId]?: Action };

/**
 * Advances one decision point. Exactly the sides that have to act must be given an action. A missing
 * action, an action for a side that is waiting, and any action once the battle has ended throw
 * SimulatorError before anything is submitted. A choice the simulator refuses throws
 * IllegalChoiceError; the battle is then as the simulator left it, with the other side's accepted
 * choice possibly still recorded, so restore a snapshot to go on.
 */
export function step(battle: SimBattle, actions: StepActions): void {
  const sim = unwrap(battle);
  const choices: [SideId, string][] = [];
  for (const side of SIDE_IDS) {
    const action = actions[side];
    const hasToAct = pendingRequest(sim.getSide(side)) !== null;
    if (action && !hasToAct) {
      // Submitted anyway, it could be taken as this side's choice at the next decision point, once
      // the other side's choice has moved the battle on.
      const why = sim.ended ? 'the battle has ended' : `${side} is waiting`;
      throw new SimulatorError(`${side} was given an action but ${why}; nothing was submitted`);
    }
    if (!action && hasToAct) {
      throw new SimulatorError(`${side} has to act but was given no action; nothing was submitted`);
    }
    if (action) choices.push([side, actionToChoice(action)]);
  }
  if (choices.length === 0) throw new SimulatorError('step was given no action, and no side has to act');
  for (const [side, choice] of choices) {
    const accepted = simulate(`${side} choosing "${choice}"`, () => sim.choose(side, choice));
    if (!accepted) {
      throw new IllegalChoiceError(side, choice, sim.getSide(side).choice.error || 'the simulator gave no reason');
    }
  }
}

export interface BattleStatus {
  /** 0 during team preview. */
  readonly turn: number;
  readonly ended: boolean;
  /** `null` until the battle has ended. */
  readonly winner: SideId | 'tie' | null;
}

export function statusOf(battle: SimBattle): BattleStatus {
  const sim = unwrap(battle);
  return { turn: sim.turn, ended: sim.ended, winner: winnerOf(sim) };
}

function winnerOf(sim: Battle): SideId | 'tie' | null {
  if (!sim.ended) return null;
  if (!sim.winner) return 'tie';
  for (const side of SIDE_IDS) {
    if (sim.getSide(side).name === sim.winner) return side;
  }
  throw new SimulatorError(`the simulator named a winner that is neither side: ${JSON.stringify(sim.winner)}`);
}

/** A copy of the battle's protocol log so far. It is omniscient: it holds both sides' private lines. */
export function logOf(battle: SimBattle): string[] {
  return [...unwrap(battle).log];
}
