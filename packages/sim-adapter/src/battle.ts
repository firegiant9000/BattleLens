import ps from 'pokemon-showdown';
import type { Battle, Side } from 'pokemon-showdown';
// The package's entry point does not export the function that divides a log by recipient.
import simBattle from 'pokemon-showdown/dist/sim/battle.js';
import { IllegalChoiceError, SIDE_IDS, SimulatorError, actionToChoice } from '@battlelens/core';
import type { Action, FormatId, MoveModifier, Seed, SideId } from '@battlelens/core';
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

/**
 * Replaces the battle's random generator with a new one started from `seed`, so that copies restored
 * from one snapshot can be given different random futures. Throws SimulatorError once the battle has ended.
 */
export function reseed(battle: SimBattle, seed: Seed): void {
  const sim = unwrap(battle);
  if (sim.ended) throw new SimulatorError('cannot reseed a battle that has ended');
  simulate('reseeding the battle', () => {
    sim.prng = new ps.PRNG(toSimSeed(seed));
  });
}

export type StepActions = { readonly [S in SideId]?: Action };

/**
 * Advances one decision point. Exactly the sides that have to act must be given an action. A missing
 * action, an action for a side that is waiting, and any action once the battle has ended throw
 * SimulatorError before anything is submitted. A choice the simulator refuses, or accepts without the
 * modifier it was given, throws IllegalChoiceError before the turn runs; the battle is then as the
 * simulator left it, with an accepted choice possibly still recorded, so restore a snapshot to go on.
 */
export function step(battle: SimBattle, actions: StepActions): void {
  const sim = unwrap(battle);
  const choices: [SideId, Action, string][] = [];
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
    if (action) choices.push([side, action, actionToChoice(action)]);
  }
  if (choices.length === 0) throw new SimulatorError('step was given no action, and no side has to act');
  for (const [side, action, choice] of choices) submit(sim, side, action, choice);
}

/**
 * Submits one side's choice, as the simulator's own Battle.choose does, and runs the turn once every
 * side that has to act has chosen. Throws SimulatorError when the battle has ended, the side has no
 * pending request, or its choice is already recorded. Throws IllegalChoiceError when the simulator
 * refuses the choice, or accepts it without the modifier it was given. After a refusal the battle is as
 * the simulator left it: the refused side's request is updated, and the other side's accepted choice
 * stands, so the same side can be asked again. A dropped modifier is not a refusal: the simulator has
 * already recorded the plain move, so a second `choose` for that side throws SimulatorError (already chosen).
 * When the dropped modifier comes from the last side to choose, the turn does not run, and the battle
 * cannot be advanced by `choose` or `step`; restore a snapshot.
 */
export function choose(battle: SimBattle, side: SideId, action: Action): void {
  if (!SIDE_IDS.includes(side)) throw new TypeError(`side must be p1 or p2, got ${JSON.stringify(side)}`);
  const sim = unwrap(battle);
  const simSide = sim.getSide(side);
  if (sim.ended) throw new SimulatorError(`${side} was given an action but the battle has ended`);
  if (pendingRequest(simSide) === null) throw new SimulatorError(`${side} was given an action but is waiting`);
  if (simSide.isChoiceDone()) throw new SimulatorError(`${side} has already chosen at this decision point`);
  submit(sim, side, action, actionToChoice(action));
}

function submit(sim: Battle, side: SideId, action: Action, choice: string): void {
  const simSide = sim.getSide(side);
  // The steps of the simulator's own Battle.choose, taken one at a time, so that what the simulator
  // recorded can be read before the last choice runs the turn.
  simulate(`${side} choosing "${choice}"`, () => {
    if (!simSide.choose(choice)) {
      throw new IllegalChoiceError(side, choice, simSide.choice.error || 'the simulator gave no reason');
    }
    // Battle.choose refuses this as "Incomplete choice". One singles action always completes a choice.
    if (!simSide.isChoiceDone()) throw new IllegalChoiceError(side, choice, 'the choice is incomplete');
    const dropped = droppedModifier(simSide, action);
    if (dropped) {
      throw new IllegalChoiceError(
        side,
        choice,
        `the simulator accepted the move but dropped "${dropped}", as it does when the move is forced`,
      );
    }
    if (sim.allChoicesDone()) sim.commitChoices();
  });
}

/**
 * The modifier of `action` when the simulator has just recorded the side's choice without it, else
 * `null`. For a Pokémon whose move is forced (a locked move such as Outrage, or Struggle) the simulator
 * accepts "move 1 terastallize" and records the plain move.
 */
function droppedModifier(side: Side, action: Action): MoveModifier | null {
  if (action.kind !== 'move' || !action.modifier) return null;
  const recorded = side.choice.actions.at(-1);
  // The simulator records an Ultra Burst in the `mega` field (`mega: mega || ultra`).
  const kept = { mega: recorded?.mega, zmove: recorded?.zmove, ultra: recorded?.mega, terastallize: recorded?.terastallize }[
    action.modifier
  ];
  return kept ? null : action.modifier;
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

/**
 * True when the battle has not ended and some side's active Pokémon has fainted while that side's request is not a forced
 * switch: the position after the last listed opposing Pokémon of a rebuilt battle faints (decision 0040, point 12). An
 * ordinary forced switch, which a look-ahead must play, is not a dead end.
 */
export function isDeadEnd(battle: SimBattle): boolean {
  const sim = unwrap(battle);
  if (sim.ended) return false;
  return SIDE_IDS.some((id) => {
    const side = sim.getSide(id);
    return side.active.some((pokemon) => pokemon.fainted) && !side.activeRequest?.forceSwitch;
  });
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

/**
 * The protocol lines the simulator has addressed to `side` so far: what that player's client is sent,
 * and nothing the other side alone is told. Where the log holds a private and a public version of a
 * line (after `|split|`), the side that owns it gets the private one and the other side the public one,
 * so exact HP appears for the side's own Pokémon only. Requests are not part of the log; `requestOf`
 * gives them. It reads the stored log and runs nothing, so it also works on a restored battle.
 *
 * The division is the simulator's own: the function its battle stream uses to give each player their
 * lines.
 *
 * Between two decision points the lines of the earlier call are normally a prefix of the later call's,
 * but that is not guaranteed. The simulator adds `[miss]` or `[still]` to the last `|move|` line it
 * wrote, or removes that line, and it does not forget which line that was when the turn ends: a
 * delayed move (Future Sight) that misses in a turn in which nothing else moved changes a line of an
 * earlier turn. A real client keeps such a line as it was first sent. A caller that feeds a consumer
 * step by step must therefore check that the lines it has fed are unchanged, and not assume it.
 */
export function playerLogOf(battle: SimBattle, side: SideId): string[] {
  if (!SIDE_IDS.includes(side)) throw new TypeError(`side must be p1 or p2, got ${JSON.stringify(side)}`);
  const channel = side === 'p1' ? 1 : 2;
  const log = unwrap(battle).log.join('\n');
  return simulate(`reading the lines sent to ${side}`, () => simBattle.extractChannelMessages(log, [channel])[channel]);
}
