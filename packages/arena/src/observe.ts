import type { FormatId, PlayerObservation, SideId } from '@battlelens/core';
import { legalActions, playerLogOf, requestOf } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';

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
  const log = playerLogOf(battle, side);
  const handed = stream.handed;
  if (handed.length > log.length || handed.some((line, index) => line !== log[index])) {
    throw new StreamRewrittenError(
      side,
      `the ${side} stream no longer starts with the lines already handed to its agent`,
    );
  }
  const newLines = log.slice(handed.length);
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
  handed.push(...newLines);
  return observation;
}
