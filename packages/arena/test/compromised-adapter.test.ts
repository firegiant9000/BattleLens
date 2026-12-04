import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulatorError, toFormatId } from '@battlelens/core';
import type { Action, LegalAction, PlayerAgent, PlayerObservation } from '@battlelens/core';
import { random } from '@battlelens/agents';
import { playGame } from '../src/index.js';
import { fixedTeam, gameOptions, set, team } from './helpers.js';

type Adapter = typeof import('@battlelens/sim-adapter');

/** What a test replaces; every entry gets the real function first. Reset before each test. */
interface Hooks {
  legalActions?: (original: Adapter['legalActions'], ...args: Parameters<Adapter['legalActions']>) => LegalAction[];
  choose?: (original: Adapter['choose'], ...args: Parameters<Adapter['choose']>) => void;
  playerLogOf?: (original: Adapter['playerLogOf'], ...args: Parameters<Adapter['playerLogOf']>) => string[];
  statusOf?: (original: Adapter['statusOf'], ...args: Parameters<Adapter['statusOf']>) => ReturnType<Adapter['statusOf']>;
  requestOf?: (original: Adapter['requestOf'], ...args: Parameters<Adapter['requestOf']>) => ReturnType<Adapter['requestOf']>;
  logOf?: (original: Adapter['logOf'], ...args: Parameters<Adapter['logOf']>) => string[];
}
const hooks: Hooks = {};

vi.mock('@battlelens/sim-adapter', async (importOriginal) => {
  const original = await importOriginal<Adapter>();
  return {
    ...original,
    legalActions: (...args: Parameters<Adapter['legalActions']>) =>
      hooks.legalActions ? hooks.legalActions(original.legalActions, ...args) : original.legalActions(...args),
    choose: (...args: Parameters<Adapter['choose']>) =>
      hooks.choose ? hooks.choose(original.choose, ...args) : original.choose(...args),
    playerLogOf: (...args: Parameters<Adapter['playerLogOf']>) =>
      hooks.playerLogOf ? hooks.playerLogOf(original.playerLogOf, ...args) : original.playerLogOf(...args),
    statusOf: (...args: Parameters<Adapter['statusOf']>) =>
      hooks.statusOf ? hooks.statusOf(original.statusOf, ...args) : original.statusOf(...args),
    requestOf: (...args: Parameters<Adapter['requestOf']>) =>
      hooks.requestOf ? hooks.requestOf(original.requestOf, ...args) : original.requestOf(...args),
    logOf: (...args: Parameters<Adapter['logOf']>) =>
      hooks.logOf ? hooks.logOf(original.logOf, ...args) : original.logOf(...args),
  };
});

beforeEach(() => {
  for (const key of Object.keys(hooks) as (keyof Hooks)[]) delete hooks[key];
});

const AG = toFormatId('gen9nationaldexag');
const PIKACHU = set('Pikachu', ['Ability: Static'], ['Thunderbolt', 'Quick Attack']);
const DUGTRIO_TRAP = set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake']);
const SEISMIC_BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss']);

interface Scripted extends PlayerAgent {
  readonly observations: PlayerObservation[];
}

/** Answers team preview with `default`; at a decision it asks `pick`. */
function scripted(pick: (o: PlayerObservation) => LegalAction): Scripted {
  const observations: PlayerObservation[] = [];
  return {
    kind: 'player',
    info: { id: 'scripted', version: '1', settings: {}, datasets: [] },
    observations,
    start() {
      return (o): Action => {
        const preview = o.legalActions.find((a) => a.kind === 'default');
        if (preview !== undefined) return preview;
        observations.push(o);
        return pick(o);
      };
    },
  };
}

const first = (o: PlayerObservation): LegalAction => o.legalActions[0]!;

function playAg(p1Team: string, p2Team: string, p1: PlayerAgent, p2: PlayerAgent) {
  const options = gameOptions(AG, 0, { p1, p2 });
  return playGame({ ...options, teams: { p1: fixedTeam(p1Team), p2: fixedTeam(p2Team) } });
}

function playRandom(p1: PlayerAgent = random, p2: PlayerAgent = random) {
  return playGame(gameOptions(toFormatId('gen9randombattle'), 3, { p1, p2 }));
}

describe('choice-refused', () => {
  it('a listed action the simulator refuses and that was not flagged compromises, with a refused event', () => {
    hooks.legalActions = (original, battle, side, view) => {
      const list = original(battle, side, view);
      const hasMove = list.some((a) => a.kind === 'move');
      return side === 'p1' && hasMove ? [...list, { kind: 'move', slot: 1, modifier: 'mega' }] : list;
    };
    const p1 = scripted((o) => o.legalActions.find((a) => a.kind === 'move' && a.modifier === 'mega')!);
    const record = playAg(team(PIKACHU), team(PIKACHU), p1, scripted(first));
    expect(record.compromised).toMatchObject({ reason: 'choice-refused', side: 'p1' });
    expect(record.events.at(-1)).toMatchObject({ side: 'p1', outcome: 'refused' });
    expect(record.result).toMatchObject({ ended: false, winner: null });
  });

  it('a flagged action that is still listed after the refusal compromises; the agent was asked once', () => {
    hooks.legalActions = (original, battle, side, view) => {
      const list = original(battle, side, view);
      const relisted = side === 'p1' && !list.some((a) => a.kind === 'switch');
      return relisted ? [...list, { kind: 'switch', slot: 2, possiblyIllegal: true }] : list;
    };
    const p1 = scripted((o) => o.legalActions.find((a) => a.kind === 'switch' && a.possiblyIllegal === true)!);
    const record = playAg(team(SEISMIC_BLISSEY, PIKACHU), team(DUGTRIO_TRAP), p1, scripted(first));
    expect(record.compromised).toMatchObject({ reason: 'choice-refused', side: 'p1' });
    expect(record.events.at(-1)).toMatchObject({ side: 'p1', outcome: 'refused' });
    expect(p1.observations).toHaveLength(1);
    expect(record.result.winner).toBeNull();
  });
});

describe('simulator-error', () => {
  it('choose throwing a SimulatorError records a failed submission and compromises', () => {
    let calls = 0;
    hooks.choose = (original, ...args) => {
      calls += 1;
      if (calls === 5) throw new SimulatorError('x');
      original(...args);
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'x', detail: null });
    expect(['p1', 'p2']).toContain(record.compromised!.side);
    expect(record.events.at(-1)).toEqual({
      side: record.compromised!.side,
      choice: expect.any(String),
      outcome: 'failed',
      message: 'x',
    });
    expect(record.result.winner).toBeNull();
  });

  it('legalActions throwing compromises with the side concerned and no failed event', () => {
    let calls = 0;
    hooks.legalActions = (original, ...args) => {
      calls += 1;
      if (calls === 6) throw new SimulatorError('no list');
      return original(...args);
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'no list', detail: null });
    expect(record.events.some((e) => e.outcome === 'failed')).toBe(false);
  });

  it('statusOf throwing at a loop test compromises, and playGame still returns a record', () => {
    let calls = 0;
    let lastTurn = -1;
    hooks.statusOf = (original, ...args) => {
      calls += 1;
      if (calls >= 3) throw new SimulatorError('no status');
      const status = original(...args);
      lastTurn = status.turn;
      return status;
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'no status', side: null });
    expect(record.result).toMatchObject({ ended: false, winner: null });
    expect(lastTurn).toBeGreaterThanOrEqual(0);
    expect(record.result.turns).toBe(lastTurn);
  });

  it('statusOf failing only on the read after a clean loop still compromises the game', () => {
    let endedReads = 0;
    hooks.statusOf = (original, ...args) => {
      const status = original(...args);
      if (status.ended) {
        endedReads += 1;
        if (endedReads >= 2) throw new SimulatorError('final status');
      }
      return status;
    };
    const record = playRandom();
    expect(endedReads).toBe(2);
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'final status', side: null });
    expect(record.result).toMatchObject({ ended: false, winner: null });
    expect(record.result.turns).toBeGreaterThan(0);
  });

  it('playerLogOf throwing something else is a simulator-error for that side', () => {
    hooks.playerLogOf = (original, battle, side) => {
      if (side === 'p1') throw new SimulatorError('no stream');
      return original(battle, side);
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'no stream', side: 'p1' });
    expect(record.events).toEqual([]);
  });

  it('requestOf throwing is a simulator-error for that side', () => {
    hooks.requestOf = (original, battle, side) => {
      if (side === 'p2') throw new SimulatorError('no request');
      return original(battle, side);
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'no request', side: 'p2' });
  });

  it('logOf throwing at the end is a simulator-error record, not a throw', () => {
    hooks.logOf = () => {
      throw new SimulatorError('no log');
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', message: 'no log', side: null });
    expect(record.result).toMatchObject({ ended: false, winner: null });
  });

  it('a battle that has not ended and has no legal action is a simulator-error', () => {
    hooks.legalActions = () => [];
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'simulator-error', side: null });
    expect(record.events).toEqual([]);
  });
});

describe('stream-rewritten', () => {
  it('a handed line that changes compromises with the side whose stream changed, and nothing follows', () => {
    let p2Reads = 0;
    hooks.playerLogOf = (original, battle, side) => {
      const log = original(battle, side);
      if (side !== 'p2') return log;
      p2Reads += 1;
      return p2Reads >= 3 ? ['|changed|', ...log.slice(1)] : log;
    };
    const record = playRandom();
    expect(record.compromised).toMatchObject({ reason: 'stream-rewritten', side: 'p2', detail: null });
    expect(record.events.at(-1)!.outcome).toBe('accepted');
    expect(record.result.winner).toBeNull();
  });
});

describe('stream-rewritten on the refusal re-ask', () => {
  it('a rewrite found when the refused side is asked again compromises that side', () => {
    let refused = false;
    hooks.choose = (original, ...args) => {
      try {
        original(...args);
      } catch (error) {
        refused = true;
        throw error;
      }
    };
    hooks.playerLogOf = (original, battle, side) => {
      const log = original(battle, side);
      return refused && side === 'p1' ? ['|changed|', ...log.slice(1)] : log;
    };
    const p1 = scripted((o) => o.legalActions.find((a) => a.kind === 'switch' && a.possiblyIllegal === true)!);
    const record = playAg(team(SEISMIC_BLISSEY, PIKACHU), team(DUGTRIO_TRAP), p1, scripted(first));
    expect(record.compromised).toMatchObject({ reason: 'stream-rewritten', side: 'p1' });
    expect(record.events.at(-1)).toMatchObject({ side: 'p1', outcome: 'refused' });
    expect(p1.observations).toHaveLength(1);
  });
});

describe('a simulator that relists an earlier refused action', () => {
  it('is choice-refused after the second refusal, not an endless re-ask', () => {
    let refusals = 0;
    hooks.choose = (original, battle, side, action) => {
      try {
        original(battle, side, action);
      } catch (error) {
        if (side === 'p1') refusals += 1;
        throw error;
      }
    };
    hooks.legalActions = (original, battle, side, view) => {
      const list = original(battle, side, view);
      if (side !== 'p1' || refusals === 0) return list;
      const noSwitches = list.filter((a) => a.kind !== 'switch');
      // A refused, then B listed; B refused, then A listed again.
      const relisted: LegalAction = refusals === 1 ? { kind: 'switch', slot: 3, possiblyIllegal: true }
        : { kind: 'switch', slot: 2, possiblyIllegal: true };
      return [...noSwitches, relisted];
    };
    const p1 = scripted((o) => o.legalActions.find((a) => a.kind === 'switch' && a.possiblyIllegal === true)!);
    const third = set('Chansey', ['Ability: Natural Cure'], ['Seismic Toss']);
    const record = playAg(team(SEISMIC_BLISSEY, PIKACHU, third), team(DUGTRIO_TRAP), p1, scripted(first));
    expect(record.compromised).toMatchObject({ reason: 'choice-refused', side: 'p1' });
    expect(refusals).toBe(2);
    expect(p1.observations).toHaveLength(2);
    expect(record.events.filter((e) => e.outcome === 'refused')).toHaveLength(2);
  });
});

describe('a thrown value that cannot be read', () => {
  it('an agent that throws a revoked Proxy is still an agent-error', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const agent: PlayerAgent = {
      kind: 'player',
      info: { id: 'revoked', version: '1', settings: {}, datasets: [] },
      start() {
        return (): Action => {
          throw proxy;
        };
      },
    };
    const record = playRandom(agent);
    expect(record.compromised).toMatchObject({ reason: 'agent-error', side: 'p1', detail: null });
  });

  it('an agent that throws an Error whose message getter throws is still an agent-error', () => {
    const hostile = Object.create(Error.prototype, {
      message: {
        get(): string {
          throw new Error('getter');
        },
      },
    }) as Error;
    const agent: PlayerAgent = {
      kind: 'player',
      info: { id: 'hostile', version: '1', settings: {}, datasets: [] },
      start() {
        return (): Action => {
          throw hostile;
        };
      },
    };
    const record = playRandom(agent);
    expect(record.compromised).toMatchObject({ reason: 'agent-error', side: 'p1', detail: null });
  });
});
