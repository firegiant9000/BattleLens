import type { GameStart, PlayerObservation } from '@battlelens/core';
import { createTracker, feed, viewOf } from '@battlelens/tracker';
import { readRequest } from './request.js';
import type { PlayerView } from './types.js';

/**
 * Given a GameStart once, then each observation in order; returns the view after each one. The tracker is fed
 * `newLines` and nothing else, so a view asked for again after a refusal feeds it nothing twice. A view is a
 * JSON copy. An observation whose format or side is not the game's throws an Error; a tracker error passes through.
 */
export function createPlayerView(start: GameStart): (observation: PlayerObservation) => PlayerView {
  const tracker = createTracker();
  return (observation: PlayerObservation): PlayerView => {
    if (observation.format !== start.format) {
      throw new Error(`the observation is for format ${observation.format}, the game is ${start.format}`);
    }
    if (observation.side !== start.side) {
      throw new Error(`the observation is for side ${observation.side}, the game is ${start.side}`);
    }
    // The request is read first: one that cannot be read throws before the tracker has taken any line.
    const own = readRequest(observation.request);
    if (own.side !== start.side) {
      throw new Error(`the request is for side ${own.side}, the game is ${start.side}`);
    }
    feed(tracker, observation.newLines);
    const tracked = viewOf(tracker);
    const view: PlayerView = {
      format: start.format,
      side: start.side,
      turn: tracked.turn,
      requestKind: own.kind,
      team: own.team,
      activeRequest: own.activeRequest,
      legalActions: observation.legalActions,
      tracked,
    };
    return JSON.parse(JSON.stringify(view)) as PlayerView;
  };
}
