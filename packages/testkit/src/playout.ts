import { mulberry32 } from '@battlelens/core';
import type { FormatId, SideId } from '@battlelens/core';
import { create, legalActions, statusOf, step } from '@battlelens/sim-adapter';
import type { SimBattle, StepActions } from '@battlelens/sim-adapter';
import { seed4 } from './random.js';

export interface PlayoutOptions {
  readonly format: FormatId;
  /** Packed teams. */
  readonly teams: Readonly<Record<SideId, string>>;
  /** Seeds both the battle and the choice of actions. */
  readonly seedNumber: number;
  /** The playout stops, not ended, once the battle reaches this turn. Default 300. */
  readonly maxTurns?: number;
}

export interface PlayoutRecord {
  readonly ended: boolean;
  readonly turns: number;
  readonly decisions: number;
  readonly winner: SideId | 'tie' | null;
}

export interface PlayoutResult {
  readonly record: PlayoutRecord;
  /** Everything that went wrong. A caller asserts this is empty; the driver never hides a failure. */
  readonly errors: readonly Error[];
}

/**
 * One uniformly random legal action for each side that has to act, with ground truth
 * (`view: 'omniscient'`). p1 draws first and a side that is waiting draws nothing, which is the draw
 * order of the round-2 experiments. Throws when neither side can act.
 */
export function randomActions(battle: SimBattle, random: () => number): StepActions {
  const p1 = legalActions(battle, 'p1', 'omniscient');
  const p2 = legalActions(battle, 'p2', 'omniscient');
  if (p1.length === 0 && p2.length === 0) throw new Error('neither side can act');
  const a1 = p1.length > 0 ? p1[Math.floor(random() * p1.length)] : undefined;
  const a2 = p2.length > 0 ? p2[Math.floor(random() * p2.length)] : undefined;
  return { ...(a1 && { p1: a1 }), ...(a2 && { p2: a2 }) };
}

/**
 * Plays one game in which both sides pick uniformly among their legal actions, with ground truth
 * (`view: 'omniscient'`). Same seeds and same draw order as round 2's Experiment A playout.
 */
export function randomPlayout(options: PlayoutOptions): PlayoutResult {
  const maxTurns = options.maxTurns ?? 300;
  let record: PlayoutRecord = { ended: false, turns: 0, decisions: 0, winner: null };
  const errors: Error[] = [];
  try {
    const battle = create({ format: options.format, seed: seed4(options.seedNumber), teams: options.teams });
    const random = mulberry32(options.seedNumber * 31 + 7);
    let decisions = 0;
    let status = statusOf(battle);
    while (!status.ended && status.turn < maxTurns) {
      step(battle, randomActions(battle, random));
      decisions++;
      status = statusOf(battle);
      record = { ended: status.ended, turns: status.turn, decisions, winner: status.winner };
    }
  } catch (error) {
    errors.push(error instanceof Error ? error : new Error(String(error)));
  }
  return { record, errors };
}
