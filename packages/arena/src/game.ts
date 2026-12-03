import { SIDE_IDS, actionToChoice } from '@battlelens/core';
import type { Action, FormatId, PlayerAgent, Seed, SideId } from '@battlelens/core';
import { getFormat } from '@battlelens/formats';
import { choose, create, legalActions, logOf, statusOf } from '@battlelens/sim-adapter';
import { jsonCopy, playerObservation } from './observe.js';
import type { SideStream } from './observe.js';
import { logHashOf } from './record.js';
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
    for (const side of SIDE_IDS) {
      if (legalActions(battle, side, 'player').length === 0) continue;
      // The answer is copied the same way as the observation, before it is used.
      actions[side] = jsonCopy(deciders[side](playerObservation(battle, format, side, streams[side], null)));
    }
    let submitted = 0;
    for (const side of SIDE_IDS) {
      const action = actions[side];
      if (action === undefined) continue;
      choose(battle, side, action);
      events.push({ side, choice: actionToChoice(action), outcome: 'accepted' });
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
