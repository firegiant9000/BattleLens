import type { Action, AgentInfo, GameStart, PlayerAgent, PlayerObservation } from '@battlelens/core';

/** A decision with the reasons it was taken for. */
export interface Explained<E> {
  readonly action: Action;
  readonly explanation: E;
}

export interface ExplainedAgent<E> {
  readonly info: AgentInfo;
  start(game: GameStart): (observation: PlayerObservation) => Explained<E>;
}

/** The agent proper: the same decisions, the action only. */
export function playerAgentOf<E>(explained: ExplainedAgent<E>): PlayerAgent {
  return {
    kind: 'player',
    info: explained.info,
    start(game) {
      const decide = explained.start(game);
      return (observation) => decide(observation).action;
    },
  };
}

/** Throws an Error matching /gen9randombattle/ for any other format. */
export function requireRandomBattle(game: GameStart, agentId: string): void {
  if (game.format !== 'gen9randombattle') {
    throw new Error(`${agentId} plays gen9randombattle only, not ${game.format}`);
  }
}
