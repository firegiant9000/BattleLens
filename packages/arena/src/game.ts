import { IllegalChoiceError, SIDE_IDS, actionToChoice } from '@battlelens/core';
import type { Action, FormatId, LegalAction, PlayerAgent, Seed, SideId } from '@battlelens/core';
import { getFormat } from '@battlelens/formats';
import { choose, create, legalActions, logOf, statusOf } from '@battlelens/sim-adapter';
import { jsonCopy, playerObservation } from './observe.js';
import type { SideStream } from './observe.js';
import { logHashOf, sameAction } from './record.js';
import type { GameEvent, GameRecord, Provenance, RecordAgent, RecordTeam } from './record.js';

export interface PlayGameOptions {
  readonly format: FormatId;
  readonly seed: Seed;
  readonly teams: Readonly<Record<SideId, RecordTeam>>;
  readonly agents: Readonly<Record<SideId, PlayerAgent>>;
  readonly agentSeeds: Readonly<Record<SideId, number>>;
  readonly provenance: Provenance;
  readonly pair?: { readonly index: number; readonly game: 0 | 1 };
}

function recordAgent(agent: PlayerAgent, seed: number): RecordAgent {
  const { id, version, settings, datasets } = agent.info;
  return { kind: 'player', id, version, settings, datasets, seed };
}

/**
 * Plays one game to its end. At each decision point every side that has legal actions is asked first,
 * then p1 and p2 are submitted in that order. Errors from the format lookup, the battle creation, an
 * agent's `start` and (in this task) `choose` or an agent propagate to the caller.
 */
export function playGame(options: PlayGameOptions): GameRecord {
  const { format, seed, teams, agents, agentSeeds } = options;
  getFormat(format);
  const battle = create({ format, seed, teams: { p1: teams.p1.packed, p2: teams.p2.packed } });
  const deciders = {
    p1: agents.p1.start({ format, side: 'p1', seed: agentSeeds.p1 }),
    p2: agents.p2.start({ format, side: 'p2', seed: agentSeeds.p2 }),
  };
  const streams: Record<SideId, SideStream> = { p1: { handed: [] }, p2: { handed: [] } };
  const events: GameEvent[] = [];

  while (!statusOf(battle).ended) {
    const actions: Partial<Record<SideId, Action>> = {};
    const listed: Partial<Record<SideId, readonly LegalAction[]>> = {};
    for (const side of SIDE_IDS) {
      if (legalActions(battle, side, 'player').length === 0) continue;
      const observation = playerObservation(battle, format, side, streams[side], null);
      // The arena's own copy: the agent may change the observation it was handed.
      listed[side] = jsonCopy(observation.legalActions);
      // The answer is copied the same way as the observation, before it is used.
      actions[side] = jsonCopy(deciders[side](observation));
    }
    let submitted = 0;
    for (const side of SIDE_IDS) {
      let action = actions[side];
      let offered = listed[side];
      if (action === undefined || offered === undefined) continue;
      // An ordinary refusal asks this side alone again; the other side is settled after it (spec 6.6).
      for (;;) {
        try {
          choose(battle, side, action);
        } catch (error) {
          if (!(error instanceof IllegalChoiceError)) throw error;
          const refusedAction = action;
          const match = offered.find((candidate) => sameAction(candidate, refusedAction));
          if (match === undefined || match.possiblyIllegal !== true) {
            // S1-15 turns this into a `choice-refused` compromise.
            throw new Error(`${side}'s choice "${error.choice}" was refused and the action was not flagged possiblyIllegal in the list given to its agent: ${error.reason}`);
          }
          events.push({ side, choice: error.choice, outcome: 'refused', reason: error.reason });
          if (legalActions(battle, side, 'player').some((candidate) => sameAction(candidate, refusedAction))) {
            // S1-14/S1-15 turn this into a `choice-refused` compromise.
            throw new Error(`${side}'s choice "${error.choice}" was refused and the refused action is still on the list read after the refusal (choice-refused):${error.reason}`);
          }
          // The refusal can put nothing in the side's stream, so `newLines` is empty.
          const { possiblyIllegal: _flag, ...plain } = match;
          const observation = playerObservation(battle, format, side, streams[side], {
            action: plain,
            reason: error.reason,
          });
          offered = jsonCopy(observation.legalActions);
          action = jsonCopy(deciders[side](observation));
          continue;
        }
        events.push({ side, choice: actionToChoice(action), outcome: 'accepted' });
        break;
      }
      submitted += 1;
    }
    if (submitted === 0) {
      throw new Error('the battle has not ended and neither side has a legal action');
    }
  }

  const status = statusOf(battle);
  return {
    schema: 1,
    label: 'player',
    format,
    seed: jsonCopy(seed),
    teams: jsonCopy({ p1: teams.p1, p2: teams.p2 }),
    agents: jsonCopy({ p1: recordAgent(agents.p1, agentSeeds.p1), p2: recordAgent(agents.p2, agentSeeds.p2) }),
    pair: options.pair === undefined ? null : jsonCopy(options.pair),
    events,
    result: { ended: status.ended, winner: status.winner, turns: status.turn },
    logHash: logHashOf(logOf(battle)),
    compromised: null,
    provenance: jsonCopy(options.provenance),
  };
}
