import type { FormatId, PlayerObservation, SideId } from '@battlelens/core';
import { legalActions, playerLogOf, requestOf, truthOf } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import type { OracleObservation } from './oracle.js';

/** The lines already handed to one side's agent. */
export interface SideStream {
  readonly handed: string[];
}

/** A line already handed to an agent is no longer the same in the simulator's log for that side. */
export class StreamRewrittenError extends Error {
  constructor(
    readonly side: SideId,
    message: string,
  ) {
    super(message);
    this.name = 'StreamRewrittenError';
  }
}

export function jsonCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * What one side's agent is told now: its request, its legal actions and the lines of its own stream
 * it has not yet been given. The lines are recorded in `stream.handed`. The result is a copy, so what
 * an agent does to it changes nothing here.
 */
export function playerObservation(
  battle: SimBattle,
  format: FormatId,
  side: SideId,
  stream: SideStream,
  refused: PlayerObservation['refused'],
): PlayerObservation {
  const newLines = newLinesOf(battle, side, stream);
  const request = requestOf(battle, side);
  if (request === null) {
    throw new Error(`the ${side} side has no request to hand to its agent`);
  }
  const observation = jsonCopy({
    format,
    side,
    request,
    legalActions: legalActions(battle, side, 'player'),
    newLines,
    refused,
  });
  // Last, so that nothing is marked as handed unless an observation is returned.
  stream.handed.push(...newLines);
  return observation;
}

/** The lines of a side's own stream not yet handed to its agent; throws when a handed line has changed. */
function newLinesOf(battle: SimBattle, side: SideId, stream: SideStream): string[] {
  const log = playerLogOf(battle, side);
  const handed = stream.handed;
  if (handed.length > log.length || handed.some((line, index) => line !== log[index])) {
    throw new StreamRewrittenError(
      side,
      `the ${side} stream no longer starts with the lines already handed to its agent`,
    );
  }
  return log.slice(handed.length);
}

/**
 * What one side's oracle agent is told now: the same as a player's observation (same stream rule, no
 * `refused`), its legal actions listed omniscient, and the ground truth. The whole value is a copy.
 */
export function oracleObservation(
  battle: SimBattle,
  format: FormatId,
  side: SideId,
  stream: SideStream,
): OracleObservation {
  const newLines = newLinesOf(battle, side, stream);
  const request = requestOf(battle, side);
  if (request === null) {
    throw new Error(`the ${side} side has no request to hand to its agent`);
  }
  const observation = jsonCopy({
    format,
    side,
    request,
    legalActions: legalActions(battle, side, 'omniscient'),
    newLines,
    truth: truthOf(battle),
  });
  stream.handed.push(...newLines);
  return observation;
}
