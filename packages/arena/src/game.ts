import { AdapterError, IllegalChoiceError, SIDE_IDS, actionToChoice } from '@battlelens/core';
import type {
  Action,
  FormatId,
  LegalAction,
  PlayerAgent,
  PlayerObservation,
  Seed,
  SideId,
} from '@battlelens/core';
import { getFormat } from '@battlelens/formats';
import { choose, create, legalActions, logOf, statusOf } from '@battlelens/sim-adapter';
import { jsonCopy, playerObservation } from './observe.js';
import type { SideStream } from './observe.js';
import { logHashOf, sameAction } from './record.js';
import type { Compromise, GameEvent, GameRecord, Provenance, RecordAgent, RecordTeam } from './record.js';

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

/** Thrown inside `playGame` to stop the game with a compromise; never leaves `playGame`. */
class CompromiseSignal extends Error {
  constructor(readonly compromise: Compromise) {
    super(compromise.message);
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    return String(error);
  } catch {
    // A thrown value with no string form (a null-prototype object, a throwing toString) still compromises.
    return 'the agent threw a value that has no string form';
  }
}

/** True when `answer` has exactly the fields of `entry` (and `possiblyIllegal` only as true) with equal values. */
function isExactly(entry: LegalAction, answer: object): boolean {
  const { possiblyIllegal: _flag, ...want } = entry;
  const { possiblyIllegal: given, ...got } = answer as Record<string, unknown>;
  if (given !== undefined && given !== true) return false;
  const wantKeys = Object.keys(want);
  const gotRecord = got as Record<string, unknown>;
  const wantRecord = want as Record<string, unknown>;
  return (
    Object.keys(gotRecord).length === wantKeys.length &&
    wantKeys.every((key) => key in gotRecord && gotRecord[key] === wantRecord[key])
  );
}

/** The JSON text of an answer, or null when it has none (undefined, a function, a cycle, ...). */
function jsonTextOf(answer: unknown): string | null {
  try {
    return JSON.stringify(answer) ?? null;
  } catch {
    // A value with no JSON text (a cycle, a BigInt) is reported as `detail: null`; the caller compromises.
    return null;
  }
}

/**
 * Asks one agent and checks the answer against the arena's own copy of the list it was given. An agent that
 * throws, or answers with anything that is not a listed action, compromises the game (spec 6.6).
 */
function answerOf(
  side: SideId,
  decide: (observation: PlayerObservation) => Action,
  observation: PlayerObservation,
  offered: readonly LegalAction[],
): Action {
  let answer: unknown;
  try {
    answer = decide(observation);
  } catch (error) {
    if (error instanceof AdapterError) {
      throw new CompromiseSignal({ reason: 'calculator-error', side, message: error.message, detail: error.reason });
    }
    throw new CompromiseSignal({ reason: 'agent-error', side, message: messageOf(error), detail: null });
  }
  const text = jsonTextOf(answer);
  const copy: unknown = text === null ? undefined : JSON.parse(text);
  if (typeof copy === 'object' && copy !== null && offered.some((entry) => isExactly(entry, copy))) {
    return copy as Action;
  }
  throw new CompromiseSignal({
    reason: 'agent-unlisted-action',
    side,
    message: `${side}'s answer is not an action from the list given to its agent`,
    detail: text,
  });
}

/**
 * Plays one game to its end. At each decision point every side that has legal actions is asked first,
 * then p1 and p2 are submitted in that order. An agent that throws or answers with anything but a listed
 * action, and a refusal that is not the ordinary kind, compromise the game: it stops with a record that
 * names the reason. Errors from the format lookup, the battle creation, an agent's `start` and any other
 * simulator error still propagate to the caller until S1-15 handles them.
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
  let compromised: Compromise | null = null;

  try {
    playUntilEnd();
  } catch (error) {
    if (!(error instanceof CompromiseSignal)) throw error;
    compromised = error.compromise;
  }

  function playUntilEnd(): void {
    while (!statusOf(battle).ended) {
      const actions: Partial<Record<SideId, Action>> = {};
      const listed: Partial<Record<SideId, readonly LegalAction[]>> = {};
      for (const side of SIDE_IDS) {
        if (legalActions(battle, side, 'player').length === 0) continue;
        const observation = playerObservation(battle, format, side, streams[side], null);
        // The arena's own copy: the agent may change the observation it was handed.
        listed[side] = jsonCopy(observation.legalActions);
        actions[side] = answerOf(side, deciders[side], observation, listed[side]);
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
              throw new CompromiseSignal({
                reason: 'choice-refused',
                side,
                message: `${side}'s choice "${error.choice}" was refused and the action was not flagged ` +
                  `possiblyIllegal in the list given to its agent: ${error.reason}`,
                detail: null,
              });
            }
            events.push({ side, choice: error.choice, outcome: 'refused', reason: error.reason });
            if (legalActions(battle, side, 'player').some((candidate) => sameAction(candidate, refusedAction))) {
              throw new CompromiseSignal({
                reason: 'choice-refused',
                side,
                message: `${side}'s choice "${error.choice}" was refused and the refused action is still ` +
                  `on the list read after the refusal: ${error.reason}`,
                detail: null,
              });
            }
            // The refusal can put nothing in the side's stream, so `newLines` is empty.
            const { possiblyIllegal: _flag, ...plain } = match;
            const observation = playerObservation(battle, format, side, streams[side], {
              action: plain,
              reason: error.reason,
            });
            offered = jsonCopy(observation.legalActions);
            action = answerOf(side, deciders[side], observation, offered);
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
    result:
      compromised === null
        ? { ended: status.ended, winner: status.winner, turns: status.turn }
        : { ended: false, winner: null, turns: status.turn },
    logHash: logHashOf(logOf(battle)),
    compromised,
    provenance: jsonCopy(options.provenance),
  };
}
