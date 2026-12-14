// The inspect command (spec 6.13): plays one recorded game again and keeps what one agent was handed at one decision
// and what it decided from.
//
// The record is ground truth (its teams and seeds), so this file is under bench/, never in a package an agent can
// import. The agent under inspection is handed observations by the arena, as in any game, and nothing else: it is
// never given the record, the teams or the seed of the battle.
import { isDeepStrictEqual } from 'node:util';
import { choiceToAction, jsonCopy, playGame, sameAction } from '@battlelens/arena';
import type { Agent, GameRecord, OracleAgent, OracleObservation, RecordAgent } from '@battlelens/arena';
import type { SetTable } from '@battlelens/beliefs';
import type { Action, FormatId, GameStart, JsonObject, PlayerAgent, PlayerObservation, Seed, SideId } from '@battlelens/core';
import { oracleLookAheadExplained } from '@battlelens/oracle-agents';
import type { LookAheadSettings } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import type { PlayerView } from '@battlelens/player-view';
import { beliefMaxDamageExplained, lookAheadExplained, maxDamageExplained } from '@battlelens/reasoning-agents';

export class InspectError extends Error {}

export interface InspectDocument {
  readonly game: { readonly format: FormatId; readonly seed: Seed; readonly pair: GameRecord['pair'] };
  readonly side: SideId;
  /** Counted from 1 among the calls the side's agent was made (a re-ask after a refusal is a call). */
  readonly decision: number;
  readonly agent: RecordAgent;
  readonly oracle: boolean;
  /**
   * What the agent was handed, as it was handed in the replay; for an oracle agent it holds ground truth. Its `|t:|`
   * lines are the replay's clock, not the recorded game's (the log hash leaves them out), so they differ between replays.
   */
  readonly observation: JsonObject;
  readonly view: PlayerView;
  readonly action: Action;
  /** The agent took the first listed action (spec 6.9). */
  readonly firstListed: boolean;
  /** What the explained form returned, as JSON (see `jsonSafe`). */
  readonly explanation: JsonObject;
}

export interface InspectOptions {
  readonly record: GameRecord;
  readonly side: SideId;
  readonly decision: number;
  readonly tables: (id: string) => SetTable | undefined;
}

type Explanation = unknown;

interface ExplainedPlayer {
  readonly kind: 'player';
  readonly info: PlayerAgent['info'];
  start(game: GameStart): (observation: PlayerObservation) => { readonly action: Action; readonly explanation: Explanation };
}

interface ExplainedOracle {
  readonly kind: 'oracle';
  readonly info: OracleAgent['info'];
  start(game: GameStart): (observation: OracleObservation) => { readonly action: Action; readonly explanation: Explanation };
}

type Explained = ExplainedPlayer | ExplainedOracle;

/** The agents the command can inspect, by `info.id`. Each is made from the record's settings and the table it names. */
const REGISTRY: Readonly<Record<string, (settings: JsonObject, table: SetTable | undefined) => Explained>> = {
  'max-damage': () => ({ kind: 'player', ...maxDamageExplained }),
  'belief-max-damage': (_settings, table) => {
    if (table === undefined) throw new InspectError('belief-max-damage needs a set table');
    return { kind: 'player', ...beliefMaxDamageExplained(table) };
  },
  'look-ahead': (settings, table) => {
    if (table === undefined) throw new InspectError('look-ahead needs a set table');
    return { kind: 'player', ...lookAheadExplained(table, settings as unknown as LookAheadSettings) };
  },
  'oracle-look-ahead': (settings) => ({ kind: 'oracle', ...oracleLookAheadExplained(settings as unknown as LookAheadSettings) }),
};

/** The explained form of the agent the record names, made from the record's own settings. */
function explainedFrom(agent: RecordAgent, tables: InspectOptions['tables']): Explained {
  const make = Object.hasOwn(REGISTRY, agent.id) ? REGISTRY[agent.id] : undefined;
  if (make === undefined) {
    throw new InspectError(`the record names the agent '${agent.id}', which the inspect command does not have (it has ${Object.keys(REGISTRY).join(', ')})`);
  }
  const dataset = agent.datasets[0];
  const table = dataset === undefined ? undefined : tables(dataset);
  if (dataset !== undefined && table === undefined) {
    throw new InspectError(`the record names the set table '${dataset}', which the inspect command does not have`);
  }
  let form: Explained;
  try {
    form = make(agent.settings, table);
  } catch (error) {
    if (error instanceof InspectError) throw error;
    throw new InspectError(`the ${agent.id} agent cannot be made from the record's settings: ${(error as Error).message}`, { cause: error });
  }
  if (form.info.id !== agent.id || form.info.version !== agent.version) {
    throw new InspectError(
      `the record names ${agent.id} version ${agent.version}; the inspect command has ${form.info.id} version ${form.info.version}`,
    );
  }
  if (form.kind !== agent.kind) {
    throw new InspectError(`the record says ${agent.id} is a ${agent.kind} agent; the inspect command has it as a ${form.kind} agent`);
  }
  if (!isDeepStrictEqual(form.info.settings, agent.settings) || !isDeepStrictEqual(form.info.datasets, agent.datasets)) {
    throw new InspectError(`the ${agent.id} agent made from the record does not carry the record's settings and datasets`);
  }
  return form;
}

/**
 * The explanation as JSON. A Map becomes an array of [key, value] pairs and a Set an array of its values; anything
 * else that is not JSON (undefined, a function, a non-finite number, a class instance) is an InspectError naming
 * where it is, so no field is dropped silently.
 */
export function jsonSafe(value: unknown, path = 'explanation'): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new InspectError(`${path} is ${String(value)}, which JSON cannot hold`);
    return value;
  }
  if (Array.isArray(value)) return value.map((entry, i) => jsonSafe(entry, `${path}[${i}]`));
  if (value instanceof Map) {
    return [...value.entries()].map(([key, entry], i) => [jsonSafe(key, `${path}<key ${i}>`), jsonSafe(entry, `${path}<value ${i}>`)]);
  }
  if (value instanceof Set) return [...value].map((entry, i) => jsonSafe(entry, `${path}<${i}>`));
  if (typeof value === 'object') {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new InspectError(`${path} is a class instance, which the document does not convert`);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = jsonSafe(entry, `${path}.${key}`);
    return out;
  }
  throw new InspectError(`${path} is a ${typeof value}, which JSON cannot hold`);
}

interface Kept {
  observation: JsonObject;
  view: PlayerView;
  action: Action;
  explanation: unknown;
}

/** Plays the record's game again and returns the document for the `decision`-th decision of `side`. */
export function inspect(options: InspectOptions): InspectDocument {
  const { record, side, decision, tables } = options;
  if (!Number.isInteger(decision) || decision < 1) throw new InspectError(`the decision must be a whole number from 1, not ${String(decision)}`);
  const other: SideId = side === 'p1' ? 'p2' : 'p1';
  const recorded = record.agents[side];
  const form = explainedFrom(recorded, tables);

  let calls = 0;
  let kept: Kept | null = null;
  // The inspected side: the explained form, wrapped so the observation, the view and the explanation of one call are kept.
  const keep = (observation: PlayerObservation | OracleObservation, view: PlayerView, result: { action: Action; explanation: unknown }): void => {
    calls++;
    if (calls === decision) kept = { observation: jsonCopy(observation) as unknown as JsonObject, view, action: result.action, explanation: result.explanation };
  };
  let inspected: Agent;
  if (form.kind === 'oracle') {
    inspected = {
      kind: 'oracle',
      info: form.info,
      start(game) {
        const decide = form.start(game);
        const buildView = createPlayerView(game);
        return (observation) => {
          const { format, side: own, request, legalActions, newLines } = observation;
          const copy = jsonCopy(observation);
          const view = buildView({ format, side: own, request, legalActions, newLines, refused: null });
          const result = decide(observation);
          keep(copy, view, result);
          return result.action;
        };
      },
    };
  } else {
    inspected = {
      kind: 'player',
      info: form.info,
      start(game) {
        const decide = form.start(game);
        const buildView = createPlayerView(game);
        return (observation) => {
          const copy = jsonCopy(observation);
          const view = buildView(observation);
          const result = decide(observation);
          keep(copy, view, result);
          return result.action;
        };
      },
    };
  }

  // The other side repeats its recorded choices in order, every event of that side; it is a player agent.
  const choices = record.events.filter((event) => event.side === other).map((event) => event.choice);
  let used = 0;
  let ran = false;
  const repeater: PlayerAgent = {
    kind: 'player',
    info: { id: 'repeat-recorded-choices', version: '1', settings: {}, datasets: [] },
    start() {
      return () => {
        const choice = choices[used];
        if (choice === undefined) {
          ran = true;
          throw new Error(`the record holds ${choices.length} choices of ${other}; the replay asked for more`);
        }
        used++;
        return choiceToAction(choice);
      };
    },
  };

  const agents: Record<SideId, Agent> = side === 'p1' ? { p1: inspected, p2: repeater } : { p1: repeater, p2: inspected };
  const replay = playGame({
    format: record.format,
    seed: record.seed,
    teams: record.teams,
    agents,
    agentSeeds: { p1: record.agents.p1.seed, p2: record.agents.p2.seed },
    provenance: record.provenance,
    ...(record.pair === null ? {} : { pair: record.pair }),
  });

  const differs: string[] = [];
  if (!isDeepStrictEqual(replay.events, record.events)) differs.push('events');
  if (!isDeepStrictEqual(replay.result, record.result)) differs.push('result');
  if (replay.logHash !== record.logHash) differs.push('logHash');
  // The compromise must be the same one: null-ness, reason, side and detail. Its `message` is not compared: the replay's
  // other side is a different agent, so a message that names an agent or its text can differ for the same compromise.
  const was = record.compromised;
  const now = replay.compromised;
  if (
    (was === null) !== (now === null) ||
    (was !== null && now !== null && (was.reason !== now.reason || was.side !== now.side || was.detail !== now.detail))
  ) {
    differs.push('compromised');
  }
  if (differs.length > 0) {
    const why = ran ? ` (the other side's recorded choices ran out)` : replay.compromised === null ? '' : ` (the replay stopped: ${replay.compromised.message})`;
    throw new InspectError(`the game played again differs from the record in its ${differs.join(', ')}${why}`);
  }
  const found = kept as Kept | null;
  if (found === null) throw new InspectError(`${side}'s agent made ${calls} decisions in the game; decision ${decision} does not exist`);

  const first = found.view.legalActions[0];
  const explanation = jsonSafe(found.explanation) as JsonObject;
  return {
    game: { format: record.format, seed: record.seed, pair: record.pair },
    side,
    decision,
    agent: recorded,
    oracle: form.kind === 'oracle',
    observation: found.observation,
    view: found.view,
    action: found.action,
    firstListed: first !== undefined && sameAction(found.action, first),
    explanation,
  };
}
