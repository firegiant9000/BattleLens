import { mulberry32 } from '@battlelens/core';
import type { Action, PlayerAgent } from '@battlelens/core';

/** Picks one of the legal actions uniformly, drawing from mulberry32 seeded with the game seed. */
export const random: PlayerAgent = {
  kind: 'player',
  info: { id: 'random', version: '1', settings: {}, datasets: [] },
  start(game) {
    const draw = mulberry32(game.seed);
    return (observation): Action => {
      const list = observation.legalActions;
      if (list.length === 0) throw new Error('random agent was offered no legal actions');
      const chosen = list[Math.floor(draw() * list.length)];
      if (chosen === undefined) throw new Error('random agent drew an index outside the legal actions');
      return chosen;
    };
  },
};
