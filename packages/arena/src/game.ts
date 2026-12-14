import { isDeepStrictEqual } from 'node:util';
import { AdapterError, IllegalChoiceError, SIDE_IDS, actionToChoice } from '@battlelens/core';
import type {
  Action,
  AdapterErrorReason,
  FormatId,
  GameStart,
  LegalAction,
  PlayerAgent,
  PlayerObservation,
  Seed,
  SideId,
} from '@battlelens/core';
import { getFormat } from '@battlelens/formats';
import { choose, create, legalActions, logOf, statusOf } from '@battlelens/sim-adapter';
import type { BattleStatus } from '@battlelens/sim-adapter';
import { StreamRewrittenError, jsonCopy, oracleObservation, playerObservation } from './observe.js';
import type { SideStream } from './observe.js';
import type { Agent, OracleAgent, OracleObservation } from './oracle.js';
import { logHashOf, sameAction } from './record.js';
import type { Compromise, GameEvent, GameRecord, Provenance, RecordAgent, RecordTeam } from './record.js';

export interface PlayGameOptions {
  readonly format: FormatId;
  readonly seed: Seed;
  readonly teams: Readonly<Record<SideId, RecordTeam>>;
  readonly agents: Readonly<Record<SideId, Agent>>;
  readonly agentSeeds: Readonly<Record<SideId, number>>;
  readonly provenance: Provenance;
  readonly pair?: { readonly index: number; readonly game: 0 | 1 };
}

type AgentKind = Agent['kind'];

/** The record entry for an agent, read once before the game. A bad seed or an unreadable `info` throws. */
function recordAgentOf(agent: Agent, kind: AgentKind, seed: number, side: SideId): RecordAgent {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
    throw new Error(`the ${side} agent seed must be an integer from 0 to 4294967295, not ${String(seed)}`);
  }
  // -0 is the seed 0; JSON writes it as 0, so record it as 0 rather than fail the round-trip check.
  const value = seed === 0 ? 0 : seed;
  try {
    const { id, version, settings, datasets } = agent.info;
    return { kind, id, version, settings, datasets, seed: value };
  } catch (error) {
    throw new Error(`the ${side} agent's info cannot be read: ${messageOf(error)}`);
  }
}

/** A JSON copy of `value`, or a configuration error when it has no JSON form or the copy differs from it. */
function plainCopy<T>(value: T, what: string): T {
  let copy: T;
  try {
    copy = JSON.parse(JSON.stringify(value)) as T;
  } catch (error) {
    throw new Error(`${what} cannot be copied as JSON: ${messageOf(error)}`);
  }
  if (!isDeepStrictEqual(copy, value)) {
    throw new Error(`${what} does not survive a JSON round trip unchanged (NaN, Infinity, undefined, non-plain)`);
  }
  return copy;
}

/** Reads an agent's kind once. Anything but 'player' or 'oracle' is a configuration error. */
function kindOf(agent: Agent, side: SideId): AgentKind {
  const kind: unknown = agent.kind;
  if (kind !== 'player' && kind !== 'oracle') {
    throw new Error(`the ${side} agent's kind must be 'player' or 'oracle', not ${String(kind)}`);
  }
  return kind;
}

type Decider = (observation: PlayerObservation | OracleObservation) => Action;

/** Starts the agent. `observationFor` hands it the observation of its own kind, so the narrowing below holds. */
function deciderOf(agent: Agent, kind: AgentKind, game: GameStart): Decider {
  if (kind === 'oracle') {
    const decide = (agent as OracleAgent).start(game);
    return (observation) => decide(observation as OracleObservation);
  }
  const decide = (agent as PlayerAgent).start(game);
  return (observation) => decide(observation as PlayerObservation);
}

/** Thrown inside `playGame` to stop the game with a compromise; never leaves `playGame`. */
class CompromiseSignal extends Error {
  constructor(readonly compromise: Compromise) {
    super(compromise.message);
  }
}

/** `value instanceof type`, false when the check itself throws (a revoked Proxy has no prototype to read). */
export function isInstance(value: unknown, type: abstract new (...args: never[]) => object): boolean {
  try {
    return value instanceof type;
  } catch {
    // A thrown value that cannot even be classified is none of the known kinds; callers fall back to the
    // generic reason (agent-error or simulator-error), which still compromises the game.
    return false;
  }
}

/** The message `playGame` records for a thrown value; `replayGame` derives it the same way. */
export function messageOf(error: unknown): string {
  try {
    return isInstance(error, Error) ? String((error as Error).message) : String(error);
  } catch {
    // A thrown value with no string form (a null-prototype object, a throwing toString or message getter,
    // a revoked proxy) still compromises.
    return 'a thrown value that has no message or string form';
  }
}

/** The compromise for anything the simulator or the adapter throws (or the arena's own invariant). */
function simulatorCompromise(side: SideId | null, error: unknown): Compromise {
  if (isInstance(error, StreamRewrittenError)) {
    const { side: rewritten, message } = error as StreamRewrittenError;
    return { reason: 'stream-rewritten', side: rewritten, message, detail: null };
  }
  const detail = isInstance(error, AdapterError) ? (error as AdapterError).reason : null;
  return { reason: 'simulator-error', side, message: messageOf(error), detail };
}

/** Runs one simulator or adapter step; anything it throws stops the game with a compromise. */
function guard<T>(side: SideId | null, step: () => T): T {
  try {
    return step();
  } catch (error) {
    if (isInstance(error, CompromiseSignal)) throw error;
    throw new CompromiseSignal(simulatorCompromise(side, error));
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

const ADAPTER_REASONS: ReadonlySet<string> = new Set<AdapterErrorReason>([
  'unsupported-species',
  'calculator-exception',
  'protocol-exception',
  'unlisted-species',
  'position-exception',
]);

/** The error's `reason` when it is one of the AdapterError reasons; null for anything else or a throwing read. */
function adapterReasonOf(error: unknown): string | null {
  try {
    const reason: unknown = (error as AdapterError).reason;
    return typeof reason === 'string' && ADAPTER_REASONS.has(reason) ? reason : null;
  } catch {
    // A reason that cannot be read is recorded as no detail; the game is still compromised.
    return null;
  }
}

/**
 * Asks one agent and checks the answer against the arena's own copy of the list it was given. An agent that
 * throws, or answers with anything that is not a listed action, compromises the game (spec 6.6).
 */
function answerOf(side: SideId, decide: () => Action, offered: readonly LegalAction[]): Action {
  let answer: unknown;
  try {
    answer = decide();
  } catch (error) {
    if (isInstance(error, AdapterError)) {
      throw new CompromiseSignal({
        reason: 'calculator-error',
        side,
        message: messageOf(error),
        detail: adapterReasonOf(error),
      });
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
 * action, a refusal that is not the ordinary kind, a simulator or adapter error and a rewritten stream
 * compromise the game: it stops with a record that names the reason. Errors from the format lookup, the
 * configuration checks (agent kinds, agent seeds, and the copies of the agents' info, teams, pair, provenance and
 * seed, which must survive a JSON round trip unchanged), the battle creation and an agent's `start` propagate to
 * the caller; once the battle exists nothing else does.
 */
export function playGame(options: PlayGameOptions): GameRecord {
  const { format, seed, teams, agents, agentSeeds } = options;
  getFormat(format);
  // Read once: the kind decides what each agent is handed, so it must not change during the game.
  const kinds: Record<SideId, AgentKind> = { p1: kindOf(agents.p1, 'p1'), p2: kindOf(agents.p2, 'p2') };
  // Everything the record holds besides the game itself is copied and checked now (spec 6.5 step 1): a bad value
  // is a configuration error before any battle exists, and the record shows what the game started with.
  const recordSeed = plainCopy(seed, 'the seed');
  const recordTeams = plainCopy({ p1: teams.p1, p2: teams.p2 }, 'the teams');
  const recordAgents: Record<SideId, RecordAgent> = {
    p1: plainCopy(recordAgentOf(agents.p1, kinds.p1, agentSeeds.p1, 'p1'), "the p1 agent's info"),
    p2: plainCopy(recordAgentOf(agents.p2, kinds.p2, agentSeeds.p2, 'p2'), "the p2 agent's info"),
  };
  const recordPair = options.pair === undefined ? null : plainCopy(options.pair, 'the pair');
  const recordProvenance = plainCopy(options.provenance, 'the provenance');
  const battle = create({ format, seed, teams: { p1: teams.p1.packed, p2: teams.p2.packed } });
  const deciders: Record<SideId, Decider> = {
    p1: deciderOf(agents.p1, kinds.p1, { format, side: 'p1', seed: agentSeeds.p1 }),
    p2: deciderOf(agents.p2, kinds.p2, { format, side: 'p2', seed: agentSeeds.p2 }),
  };
  const streams: Record<SideId, SideStream> = { p1: { handed: [] }, p2: { handed: [] } };
  const events: GameEvent[] = [];
  let compromised: Compromise | null = null;
  let lastStatus: BattleStatus | null = null;

  try {
    playUntilEnd();
  } catch (error) {
    if (!(error instanceof CompromiseSignal)) throw error;
    compromised = error.compromise;
  }

  /** The observation of the kind the side's agent takes. An oracle is never re-asked, so it has no refusal. */
  function observationFor(
    side: SideId,
    refused: PlayerObservation['refused'],
  ): PlayerObservation | OracleObservation {
    if (kinds[side] === 'oracle') {
      if (refused !== null) throw new Error(`${side}'s oracle agent has no refusal to be told of`);
      return oracleObservation(battle, format, side, streams[side]);
    }
    return playerObservation(battle, format, side, streams[side], refused);
  }

  function playUntilEnd(): void {
    for (;;) {
      lastStatus = guard(null, () => statusOf(battle));
      if (lastStatus.ended) return;
      const actions: Partial<Record<SideId, Action>> = {};
      const listed: Partial<Record<SideId, readonly LegalAction[]>> = {};
      for (const side of SIDE_IDS) {
        if (guard(side, () => legalActions(battle, side, 'player')).length === 0) continue;
        const observation = guard(side, () => observationFor(side, null));
        // The arena's own copy: the agent may change the observation it was handed.
        listed[side] = jsonCopy(observation.legalActions);
        actions[side] = answerOf(side, () => deciders[side](observation), listed[side]);
      }
      let submitted = 0;
      for (const side of SIDE_IDS) {
        let action = actions[side];
        let offered = listed[side];
        if (action === undefined || offered === undefined) continue;
        // An ordinary refusal asks this side alone again; the other side is settled after it (spec 6.6).
        const refusedHere: Action[] = [];
        for (;;) {
          try {
            choose(battle, side, action);
          } catch (error) {
            if (!isInstance(error, IllegalChoiceError)) {
              const compromise = simulatorCompromise(side, error);
              if (compromise.reason === 'simulator-error') {
                const choice = actionToChoice(action);
                events.push({ side, choice, outcome: 'failed', message: compromise.message });
              }
              throw new CompromiseSignal(compromise);
            }
            const refused = error as IllegalChoiceError;
            const refusedAction = action;
            refusedHere.push(refusedAction);
            const listedNow: readonly LegalAction[] = offered;
            const match: LegalAction | undefined = listedNow.find((candidate) => sameAction(candidate, refusedAction));
            events.push({ side, choice: refused.choice, outcome: 'refused', reason: refused.reason });
            if (match === undefined || match.possiblyIllegal !== true) {
              throw new CompromiseSignal({
                reason: 'choice-refused',
                side,
                message: `${side}'s choice "${refused.choice}" was refused and the action was not flagged ` +
                  `possiblyIllegal in the list given to its agent: ${refused.reason}`,
                detail: null,
              });
            }
            const relisted = guard(side, () => legalActions(battle, side, 'player'));
            // Every action refused for this side at this decision point, not only the latest: a simulator
            // that relists an earlier one would otherwise keep this side being asked forever.
            if (relisted.some((candidate) => refusedHere.some((earlier) => sameAction(candidate, earlier)))) {
              throw new CompromiseSignal({
                reason: 'choice-refused',
                side,
                message: `${side}'s choice "${refused.choice}" was refused and a refused action is still ` +
                  `on the list read after the refusal: ${refused.reason}`,
                detail: null,
              });
            }
            // The refusal can put nothing in the side's stream, so `newLines` is empty.
            const { possiblyIllegal: _flag, ...plain } = match;
            const refusal: PlayerObservation['refused'] = { action: plain, reason: refused.reason };
            const observation = guard(side, () => observationFor(side, refusal));
            offered = jsonCopy(observation.legalActions);
            action = answerOf(side, () => deciders[side](observation), offered);
            continue;
          }
          events.push({ side, choice: actionToChoice(action), outcome: 'accepted' });
          break;
        }
        submitted += 1;
      }
      if (submitted === 0) {
        throw new CompromiseSignal(
          simulatorCompromise(null, new Error('the battle has not ended and neither side has a legal action')),
        );
      }
    }
  }

  // `statusOf` or `logOf` can be the very call that stopped the game, or can fail only here after a clean
  // loop, so these reads cannot be allowed to throw out. A read that fails compromises the game as a
  // simulator error if it was not already, so the fallback values below only ever go into a compromised record.
  const status = readFinalStatus();
  const log = readFinalLog();

  function readFinalStatus(): BattleStatus {
    try {
      return statusOf(battle);
    } catch (error) {
      compromised ??= simulatorCompromise(null, error);
      // Reachable only when this read itself failed; the record is then always compromised. The turn is the
      // last one read, or 0 when even the loop's first read failed (no turn was ever read).
      return lastStatus ?? { turn: 0, ended: false, winner: null };
    }
  }

  function readFinalLog(): string[] {
    try {
      return logOf(battle);
    } catch (error) {
      compromised ??= simulatorCompromise(null, error);
      // Reachable only when `logOf` itself failed; the record is then always compromised. No log was read,
      // so the hash is that of an empty log.
      return [];
    }
  }

  return {
    schema: 1,
    label: kinds.p1 === 'oracle' || kinds.p2 === 'oracle' ? 'oracle' : 'player',
    format,
    seed: recordSeed,
    teams: recordTeams,
    agents: recordAgents,
    pair: recordPair,
    events,
    result:
      compromised === null
        ? { ended: status.ended, winner: status.winner, turns: status.turn }
        : { ended: false, winner: null, turns: status.turn },
    logHash: logHashOf(log),
    compromised: compromised === null ? null : jsonCopy(compromised),
    provenance: recordProvenance,
  };
}
