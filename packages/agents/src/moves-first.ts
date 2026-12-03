import { mulberry32 } from '@battlelens/core';
import type { Action, LegalAction, PlayerAgent } from '@battlelens/core';

/**
 * Never switches voluntarily and uses a gimmick as soon as one is offered. It picks uniformly among
 * the first non-empty group, in order: listed moves with a modifier, listed plain moves, everything
 * listed. A move flagged `possiblyIllegal` is still a move.
 */
export const movesFirst: PlayerAgent = {
  kind: 'player',
  info: { id: 'moves-first', version: '1', settings: {}, datasets: [] },
  start(game) {
    const draw = mulberry32(game.seed);
    return (observation): Action => {
      const list = observation.legalActions;
      if (list.length === 0) throw new Error('moves-first agent was offered no legal actions');
      const withModifier = list.filter((a) => a.kind === 'move' && a.modifier !== undefined);
      const plainMoves = list.filter((a) => a.kind === 'move');
      const group: readonly LegalAction[] =
        withModifier.length > 0 ? withModifier : plainMoves.length > 0 ? plainMoves : list;
      const chosen = group[Math.floor(draw() * group.length)];
      if (chosen === undefined) throw new Error('moves-first agent drew an index outside its group');
      return chosen;
    };
  },
};
