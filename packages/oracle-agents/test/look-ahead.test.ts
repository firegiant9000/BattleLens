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
function stoppingOpponent(stopAt: number): PlayerAgent {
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
        return first.kind === 'switch' ? { kind: 'switch', slot: first.slot } : { kind: 'move', slot: first.slot };
      };
    },
  };
}

const team = (seed: number) => ({ packed: generateTeam(RANDOM, seed4(seed)), source: { kind: 'generated' as const, seed: seed4(seed) } });

function play(oracle: OracleAgent, oracleSide: 'p1' | 'p2', g: number, stopAt: number) {
  const other = oracleSide === 'p1' ? 'p2' : 'p1';
  return playGame({
    format: RANDOM,
    seed: seed4(BATTLE_SEED + g),
    teams: { p1: team(TEAM_SEED + 2 * g), p2: team(TEAM_SEED + 2 * g + 1) },
    agents: { [oracleSide]: oracle, [other]: stoppingOpponent(stopAt) } as { p1: OracleAgent | PlayerAgent; p2: OracleAgent | PlayerAgent },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

interface Seen {
  readonly observation: OracleObservation;
  readonly explanation: OracleLookAheadExplanation;
}

/** Plays one game with the explained agent as p1, keeping every decision. */
function watch(g: number, stopAt: number): { seen: Seen[]; game: GameStart } {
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
        seen.push({ observation: structuredClone(observation), explanation: decision.explanation });
        return decision.action;
      };
    },
  };
  play(watching, 'p1', g, stopAt);
  if (started === null) throw new Error('the game never started the agent');
  return { seen, game: started };
}

describe('oracle-look-ahead', () => {
  it.each([['p1'], ['p2']] as const)('a game with oracle-look-ahead as %s is labelled oracle', { timeout: 60_000 }, (side) => {
    const record = play(oracleLookAhead(SETTINGS), side, 0, 4);
    expect(record.label).toBe('oracle');
  });

  it('its samples are k copies of the true sets of the opposing Pokémon that have appeared', { timeout: 60_000 }, () => {
    const { seen } = watch(1, 6);
    const tables = seen.filter((d) => d.explanation.took === 'table');
    expect(tables.length).toBeGreaterThanOrEqual(2);
    for (const { observation, explanation } of tables) {
      const other = observation.side === 'p1' ? 'p2' : 'p1';
      const trueSets = explanation.trueSets;
      expect(trueSets).not.toBeNull();
      expect(trueSets!.length).toBeGreaterThanOrEqual(1);
      expect(trueSets!.length).toBeLessThanOrEqual(observation.truth.sides[other].team.length);
      for (const set of trueSets!) {
        expect(observation.truth.sides[other].team.some((p) => JSON.stringify(p.created) === JSON.stringify(set))).toBe(true);
      }
      expect(explanation.table!.samples).toHaveLength(SETTINGS.k);
    }
  });

  it('uses truth for nothing but the created sets', { timeout: 120_000 }, () => {
    const blank = (p: PokemonTruth): PokemonTruth => ({ name: p.name, created: p.created }) as unknown as PokemonTruth;
    const neutral = (truth: BattleTruth): BattleTruth => {
      const side = (s: BattleTruth['sides']['p1']) => ({ active: null, team: s.team.map(blank), conditions: {}, pending: [] });
      return { sides: { p1: side(truth.sides.p1), p2: side(truth.sides.p2) }, weather: null, terrain: null } as unknown as BattleTruth;
    };
    const inner = oracleLookAhead(SETTINGS);
    const wrapped: OracleAgent = {
      kind: 'oracle',
      info: inner.info,
      start(game) {
        const decide = inner.start(game);
        return (observation) => decide({ ...observation, truth: neutral(observation.truth) });
      },
    };
    const plainRecord = play(inner, 'p1', 2, 5);
    const wrappedRecord = play(wrapped, 'p1', 2, 5);
    expect(wrappedRecord).toEqual(plainRecord);
  });

  it('says what it is: no dataset', () => {
    expect(oracleLookAhead().info.datasets).toEqual([]);
    expect(oracleLookAhead().info).toEqual({
      id: 'oracle-look-ahead',
      version: '1',
      settings: { k: 8, score: 'hp-difference', rule: 'mean' },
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
    for (const { observation, explanation } of seen) {
      const { format, side, request, legalActions, newLines } = observation;
      const view = buildView({ format, side, request, legalActions, newLines, refused: null });
      if (explanation.took !== 'table') {
        expect(explanation.table).toBeNull();
        expect(explanation.row).toBeNull();
        continue;
      }
      tables++;
      // The only draw of a table decision is the seed.
      const seed = Math.floor(random() * 2 ** 32);
      const expected = decideRow(view, [explanation.trueSets!], SETTINGS, seed);
      expect(explanation.row).toBe(expected.row);
      expect(explanation.scores).toEqual(expected.scores);
      expect(explanation.table).toEqual(expected.table);
    }
    expect(tables).toBeGreaterThanOrEqual(2);
  });
});
