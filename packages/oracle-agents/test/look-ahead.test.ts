// S2-38: the oracle look-ahead agent: look-ahead with the true created sets as its samples.
import { describe, expect, it } from 'vitest';
import { mulberry32, toFormatId } from '@battlelens/core';
import type { Action, GameStart, PlayerAgent } from '@battlelens/core';
import { playGame } from '@battlelens/arena';
import type { OracleAgent, OracleObservation } from '@battlelens/arena';
import { decideRow } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import { generateTeam } from '@battlelens/sim-adapter';
import type { BattleTruth, PokemonTruth } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { oracleLookAhead, oracleLookAheadExplained } from '../src/index.js';
import type { OracleLookAheadExplanation } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const PROVENANCE = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: {},
};
const SETTINGS = { k: 1, score: 'hp-difference', rule: 'mean' } as const;

/** Battle seeds 310.. and team seeds 410.. : outside the reporting seeds (5_000_000 and 6_000_000). */
const BATTLE_SEED = 310;
const TEAM_SEED = 410;

/** Takes the first listed action, and throws at its `stopAt`-th decision after team preview so the game ends there. */
function stoppingOpponent(stopAt: number, switches = false): PlayerAgent {
  return {
    kind: 'player',
    info: { id: 'stopping-opponent', version: '1', settings: {}, datasets: [] },
    start() {
      let decisions = 0;
      return (observation): Action => {
        const first = observation.legalActions[0];
        if (first === undefined) throw new Error('no legal actions');
        if (first.kind === 'default') return { kind: 'default' };
        decisions++;
        if (decisions >= stopAt) throw new Error('stopping the game here');
        // With `switches`, it switches at each of its turns when it can, so its team order changes in the truth.
        const switchTo = switches ? observation.legalActions.find((a) => a.kind === 'switch') : undefined;
        if (switchTo !== undefined && switchTo.kind === 'switch') return { kind: 'switch', slot: switchTo.slot };
        return first.kind === 'switch' ? { kind: 'switch', slot: first.slot } : { kind: 'move', slot: first.slot };
      };
    },
  };
}

const team = (seed: number) => ({ packed: generateTeam(RANDOM, seed4(seed)), source: { kind: 'generated' as const, seed: seed4(seed) } });

function play(oracle: OracleAgent, oracleSide: 'p1' | 'p2', g: number, stopAt: number, switches = false) {
  const other = oracleSide === 'p1' ? 'p2' : 'p1';
  return playGame({
    format: RANDOM,
    seed: seed4(BATTLE_SEED + g),
    teams: { p1: team(TEAM_SEED + 2 * g), p2: team(TEAM_SEED + 2 * g + 1) },
    agents: { [oracleSide]: oracle, [other]: stoppingOpponent(stopAt, switches) } as { p1: OracleAgent | PlayerAgent; p2: OracleAgent | PlayerAgent },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

interface Seen {
  readonly observation: OracleObservation;
  readonly explanation: OracleLookAheadExplanation;
  readonly action: Action;
}

/** Plays one game with the explained agent as p1, keeping every decision. */
function watch(g: number, stopAt: number, switches = false): { seen: Seen[]; game: GameStart } {
  const seen: Seen[] = [];
  let started: GameStart | null = null;
  const explained = oracleLookAheadExplained(SETTINGS);
  const watching: OracleAgent = {
    kind: 'oracle',
    info: explained.info,
    start(game) {
      started = game;
      const decide = explained.start(game);
      return (observation) => {
        const decision = decide(observation);
        seen.push({ observation: structuredClone(observation), explanation: decision.explanation, action: decision.action });
        return decision.action;
      };
    },
  };
  play(watching, 'p1', g, stopAt, switches);
  if (started === null) throw new Error('the game never started the agent');
  return { seen, game: started };
}

describe('oracle-look-ahead', () => {
  it.each([['p1'], ['p2']] as const)('a game with oracle-look-ahead as %s is labelled oracle', { timeout: 60_000 }, (side) => {
    const record = play(oracleLookAhead(SETTINGS), side, 0, 4);
    expect(record.label).toBe('oracle');
  });

  it('its samples are k copies of the true sets of the opposing Pokémon that have appeared', { timeout: 60_000 }, () => {
    const { seen, game } = watch(4, 8, true);
    const buildView = createPlayerView(game);
    let tables = 0;
    let reordered = 0;
    for (const { observation, explanation } of seen) {
      const { format, side, request, legalActions, newLines } = observation;
      const view = buildView({ format, side, request, legalActions, newLines, refused: null });
      if (explanation.took !== 'table') continue;
      tables++;
      const other = side === 'p1' ? 'p2' : 'p1';
      const tracked = view.tracked.sides[other].team;
      const truthTeam = observation.truth.sides[other].team;
      const trueSets = explanation.trueSets;
      expect(trueSets).not.toBeNull();
      expect(trueSets!.length).toBe(tracked.length);
      tracked.forEach((t, i) => {
        const named = truthTeam.find((p) => p.name === t.name);
        expect(named).toBeDefined();
        expect(trueSets![i]).toEqual(named!.created);
      });
      // Reordered where it matters: an index lookup would hand a different created set than the name lookup.
      const differs = (i: number, name: string): boolean => {
        const at = truthTeam[i];
        const named = truthTeam.find((p) => p.name === name);
        return at !== undefined && at.name !== name && JSON.stringify(at.created) !== JSON.stringify(named!.created);
      };
      if (tracked.some((t, i) => differs(i, t.name))) reordered++;
      expect(explanation.table!.samples).toHaveLength(SETTINGS.k);
    }
    expect(tables).toBeGreaterThanOrEqual(2);
    // At least one decision where the tracked order is not the truth's team order, so an index lookup would be wrong.
    expect(reordered).toBeGreaterThanOrEqual(1);
  });

  it('uses truth for nothing but the created sets', { timeout: 120_000 }, () => {
    // A deep Proxy over the real truth: any key but `sides`, the opposing side's `team`, array access on it and each
    // Pokémon's `name` and `created` throws. (This replaces an earlier blanked copy, which proved less: a copy cannot say what was read.)
    // Reflection (`in`, keys, property descriptors) throws outright, so nothing reaches the real objects around the `get` trap.
    const guard = <T extends object>(target: T, allowed: (key: string | symbol) => boolean, wrap: (key: string | symbol, value: unknown) => unknown, what: string): T =>
      new Proxy(target, {
        get(t, key) {
          if (!allowed(key)) throw new Error(`oracle-look-ahead read ${what}.${String(key)} of the truth`);
          return wrap(key, Reflect.get(t, key));
        },
        has(_t, key) {
          throw new Error(`oracle-look-ahead asked whether ${what} has ${String(key)}`);
        },
        ownKeys() {
          throw new Error(`oracle-look-ahead listed the keys of ${what}`);
        },
        getOwnPropertyDescriptor(_t, key) {
          throw new Error(`oracle-look-ahead read the descriptor of ${what}.${String(key)}`);
        },
      });
    const isIndex = (key: string | symbol): boolean => typeof key === 'string' && /^\d+$/.test(key);
    const reads = { count: 0 };
    const restricted = (truth: BattleTruth, side: string): BattleTruth => {
      const other = side === 'p1' ? 'p2' : 'p1';
      const pokemon = (p: PokemonTruth): PokemonTruth =>
        guard(p, (k) => k === 'name' || k === 'created', (k, v) => { reads.count++; return v; }, 'pokemon');
      const team = (arr: readonly PokemonTruth[]): readonly PokemonTruth[] =>
        guard(
          arr,
          (k) => k === 'length' || isIndex(k) || k === Symbol.iterator || k === 'find',
          (k, v) => (isIndex(k) ? pokemon(v as PokemonTruth) : v),
          'team',
        );
      const sides = guard(
        truth.sides,
        (k) => k === 'p1' || k === 'p2',
        (k, v) =>
          k === other
            ? guard(v as object, (kk) => kk === 'team', (_kk, vv) => team(vv as readonly PokemonTruth[]), `sides.${other}`)
            : guard(v as object, () => false, (_kk, vv) => vv, `sides.${side}`),
        'sides',
      );
      return guard(truth, (k) => k === 'sides', () => sides, 'truth');
    };
    const inner = oracleLookAhead(SETTINGS);
    const wrapped: OracleAgent = {
      kind: 'oracle',
      info: inner.info,
      start(game) {
        const decide = inner.start(game);
        return (observation) => decide({ ...observation, truth: restricted(observation.truth, observation.side) });
      },
    };
    const plainRecord = play(inner, 'p1', 2, 6, true);
    const wrappedRecord = play(wrapped, 'p1', 2, 6, true);
    expect(wrappedRecord).toEqual(plainRecord);
    expect(reads.count).toBeGreaterThan(0);
    // The guard bites: the own side's team and a Pokémon's other fields throw.
    const probe = { sides: { p1: { team: [{ name: 'a', created: {}, hp: 1 }] }, p2: { team: [] } } } as unknown as BattleTruth;
    expect(() => restricted(probe, 'p1').sides.p1.team).toThrow(/read sides\.p1\.team/);
    expect(() => restricted(probe, 'p2').sides.p1.team[0]!.hp).toThrow(/pokemon\.hp/);
    expect(() => restricted(probe, 'p1').weather).toThrow(/truth\.weather/);
    expect(() => Object.getOwnPropertyDescriptor(restricted(probe, 'p1'), 'sides')).toThrow(/descriptor of truth\.sides/);
    expect(() => Object.keys(restricted(probe, 'p2').sides)).toThrow(/keys of sides/);
    expect(() => 'hp' in restricted(probe, 'p2').sides.p1.team[0]!).toThrow(/has hp/);
  });

  it('says what it is: no dataset', () => {
    expect(oracleLookAhead().info.datasets).toEqual([]);
    expect(oracleLookAhead().info).toEqual({
      id: 'oracle-look-ahead',
      version: '1',
      settings: { k: 8, score: 'hp-and-fainted', rule: 'half-and-half' },
      datasets: [],
    });
  });

  it('refuses k 0, k 1.5, an unknown score or rule, and another format', () => {
    expect(() => oracleLookAhead({ k: 0, score: 'hp-difference', rule: 'mean' })).toThrow(TypeError);
    expect(() => oracleLookAhead({ k: 1.5, score: 'hp-difference', rule: 'mean' })).toThrow(TypeError);
    expect(() => oracleLookAhead({ k: 1, score: 'nonsense', rule: 'mean' })).toThrow(TypeError);
    expect(() => oracleLookAhead({ k: 1, score: 'hp-difference', rule: 'toString' })).toThrow(TypeError);
    expect(() => oracleLookAhead().start({ format: toFormatId('gen9nationaldexag'), side: 'p1', seed: 1 })).toThrow(/gen9randombattle/);
  });

  it("with the same samples and seed it picks the row look-ahead's shared step picks", { timeout: 120_000 }, () => {
    const { seen, game } = watch(3, 6);
    const buildView = createPlayerView(game);
    const random = mulberry32(game.seed);
    let tables = 0;
    for (const { observation, explanation, action } of seen) {
      const { format, side, request, legalActions, newLines } = observation;
      const view = buildView({ format, side, request, legalActions, newLines, refused: null });
      if (explanation.took !== 'table') {
        expect(explanation.took).toBe(view.requestKind !== 'move' ? 'first-listed' : 'only-action');
        if (view.requestKind === 'move') expect(view.legalActions).toHaveLength(1);
        expect(explanation.table).toBeNull();
        expect(explanation.row).toBeNull();
        continue;
      }
      tables++;
      // The only draw of a table decision is the seed.
      const seed = Math.floor(random() * 2 ** 32);
      const expected = decideRow(view, [explanation.trueSets!], SETTINGS, seed);
      expect(explanation.row).toBe(expected.row);
      expect(action).toEqual(expected.table.rows[expected.row]);
      expect(explanation.scores).toEqual(expected.scores);
      expect(explanation.table).toEqual(expected.table);
    }
    expect(tables).toBeGreaterThanOrEqual(2);
  });
});
