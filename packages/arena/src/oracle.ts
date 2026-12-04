import type { AgentInfo, Action, FormatId, GameStart, LegalAction, PlayerAgent, SideId } from '@battlelens/core';
import type { BattleTruth } from '@battlelens/sim-adapter';

/** What an oracle agent is told now: a player's observation without `refused`, plus the ground truth. */
export interface OracleObservation {
  readonly format: FormatId;
  readonly side: SideId;
  readonly request: string;
  /** Listed with view 'omniscient': nothing in it is one the simulator would refuse. */
  readonly legalActions: readonly LegalAction[];
  readonly newLines: readonly string[];
  readonly truth: BattleTruth;
}

/** An agent that is given ground truth. It still gets no battle handle. */
export interface OracleAgent {
  readonly kind: 'oracle';
  readonly info: AgentInfo;
  start(game: GameStart): (observation: OracleObservation) => Action;
}

export type Agent = PlayerAgent | OracleAgent;
