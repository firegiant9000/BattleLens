import type { Action, FormatId, LegalAction, SideId } from './types.js';

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

/** What an agent says about itself. Recorded with each game so a result can be traced to the agent that played it. */
export interface AgentInfo {
  /** for example 'random' */
  readonly id: string;
  /** changed whenever the agent's behaviour changes */
  readonly version: string;
  /** everything that configures the agent; may be empty */
  readonly settings: JsonObject;
  /** ids of datasets the policy was built from; empty in Stage 1 */
  readonly datasets: readonly string[];
}

/** The information an agent gets once, when a game starts. */
export interface GameStart {
  readonly format: FormatId;
  /** the side this agent plays */
  readonly side: SideId;
  /** the agent's own seed for this game */
  readonly seed: number;
}

/**
 * What the arena hands a player agent before each decision. The agent sees only its own side. Each
 * observation is a fresh plain-data copy: changing it changes nothing in the arena.
 */
export interface PlayerObservation {
  readonly format: FormatId;
  readonly side: SideId;
  /** the JSON text of the side's own request */
  readonly request: string;
  /** listed with view 'player' */
  readonly legalActions: readonly LegalAction[];
  /** lines of the side's own stream not yet handed over */
  readonly newLines: readonly string[];
  /** `null` except when the agent is asked again after a refusal */
  readonly refused: { readonly action: Action; readonly reason: string } | null;
}

/**
 * A player agent. `start` is called once per game and returns the function that decides. Whatever
 * the agent remembers during a game lives in that function. Agents are synchronous and are called
 * with one argument, the observation, and nothing else: an agent cannot hold a battle handle.
 */
export interface PlayerAgent {
  readonly kind: 'player';
  readonly info: AgentInfo;
  start(game: GameStart): (observation: PlayerObservation) => Action;
}
