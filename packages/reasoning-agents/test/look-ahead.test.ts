// S2-37: the look-ahead agent: it draws k samples from its beliefs, builds the table and plays the row the rule picks.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, GameStart, PlayerAgent, PlayerObservation } from '@battlelens/core';
import { playGame } from '@battlelens/arena';
import { movesFirst } from '@battlelens/agents';
import { scoreTable, SCORES } from '@battlelens/payoff';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { lookAhead, lookAheadExplained } from '../src/index.js';
import type { LookAheadExplanation } from '../src/index.js';
import { plain } from '../src/damage-rule.js';
import { suiteTable } from './helpers.js';

const RANDOM = toFormatId('gen9randombattle');
const PROVENANCE = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: {},
};

/** Battle seeds 300.. and team seeds 400.. : outside the reporting seeds (5_000_000 and 6_000_000). */
const BATTLE_SEED = 300;
const TEAM_SEED = 400;

interface Seen {
  readonly observation: PlayerObservation;
  readonly action: Action;
  readonly explanation: LookAheadExplanation;
}

/** Plays game `g` as p1 with the explained agent, keeping every decision it took (until `enough` says stop watching). */
function watch(g: number, k: number, enough: (seen: readonly Seen[]) => boolean): { seen: Seen[]; game: GameStart | null } {
  const seen: Seen[] = [];
  let started: GameStart | null = null;
  const explained = lookAheadExplained(suiteTable(), { k, score: 'hp-difference', rule: 'mean' });
  const watching: PlayerAgent = {
    kind: 'player',
    info: explained.info,
    start(game) {
      started = game;
      const decide = explained.start(game);
      return (observation) => {
        const decision = decide(observation);
        if (!enough(seen)) seen.push({ observation, action: decision.action, explanation: decision.explanation });
        return decision.action;
      };
    },
  };
  const team = (seed: number) => ({ packed: generateTeam(RANDOM, seed4(seed)), source: { kind: 'generated' as const, seed: seed4(seed) } });
  const record = playGame({
    format: RANDOM,
    seed: seed4(BATTLE_SEED + g),
    teams: { p1: team(TEAM_SEED + 2 * g), p2: team(TEAM_SEED + 2 * g + 1) },
    agents: { p1: watching, p2: movesFirst },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
  expect(record.compromised).toBeNull();
  return { seen, game: started };
}

describe('look-ahead', () => {
  it('says what it is, and names its table', () => {
    const table = suiteTable();
    const agent = lookAhead(table, { k: 3, score: 'hp-and-fainted', rule: 'worst-case' });
    expect(agent.info).toEqual({
      id: 'look-ahead',
      version: '1',
      settings: { k: 3, score: 'hp-and-fainted', rule: 'worst-case' },
      datasets: [table.id],
    });
    expect(lookAhead(table).info.settings).toEqual({ k: 8, score: 'hp-difference', rule: 'mean' });
  });

  it('refuses k 0, k 1.5 and an unknown score or rule', () => {
    const table = suiteTable();
    expect(() => lookAhead(table, { k: 0, score: 'hp-difference', rule: 'mean' })).toThrow(TypeError);
    expect(() => lookAhead(table, { k: 1.5, score: 'hp-difference', rule: 'mean' })).toThrow(TypeError);
    expect(() => lookAheadExplained(table, { k: 1, score: 'nonsense', rule: 'mean' })).toThrow(TypeError);
    expect(() => lookAheadExplained(table, { k: 1, score: 'hp-difference', rule: 'nonsense' })).toThrow(TypeError);
    expect(() => lookAheadExplained(table, { k: 1, score: 'toString', rule: 'mean' })).toThrow(TypeError);
  });

  it('its answer is the row decideRow picks from its own samples', { timeout: 60_000 }, () => {
    const { seen } = watch(0, 1, (s) => s.filter((d) => d.explanation.took === 'table').length >= 3);
    const tables = seen.filter((d) => d.explanation.took === 'table');
    expect(tables.length).toBeGreaterThanOrEqual(3);
    for (const { observation, action, explanation } of tables) {
      expect(explanation.row).not.toBeNull();
      expect(action).toEqual(plain(observation.legalActions[explanation.row as number]!));
      expect(explanation.samples).toHaveLength(1);
      expect(explanation.beliefs).not.toBeNull();
      expect(explanation.table!.samples).toHaveLength(1);
      expect(explanation.scores).toEqual(scoreTable(explanation.table!, SCORES['hp-difference']!));
    }
  });

  it('k samples are drawn: with k 3 the explanation holds three', { timeout: 60_000 }, () => {
    const { seen } = watch(1, 3, (s) => s.some((d) => d.explanation.took === 'table'));
    const decision = seen.find((d) => d.explanation.took === 'table');
    expect(decision).toBeDefined();
    expect(decision!.explanation.samples).toHaveLength(3);
    expect(decision!.explanation.table!.samples).toHaveLength(3);
    expect(decision!.explanation.scores).toHaveLength(3);
  });

  it('takes the first listed action at a forced switch, and the only action when there is one', { timeout: 120_000 }, () => {
    const noBeliefsDrawn = { beliefs: null, samples: null, table: null, scores: null, row: null };
    let forced: Seen | undefined;
    for (let g = 0; g < 12 && forced === undefined; g++) {
      const played = watch(g, 1, () => false);
      forced = played.seen.find((d) => d.observation.legalActions.length > 1 && d.explanation.took === 'first-listed');
    }
    expect(forced).toBeDefined();
    expect(forced!.action).toEqual(plain(forced!.observation.legalActions[0]!));
    expect(forced!.explanation).toEqual({ took: 'first-listed', ...noBeliefsDrawn });

    // One legal action on a move request: the observation is cut down to its first action before the agent sees it.
    const explained = lookAheadExplained(suiteTable());
    const took: LookAheadExplanation[] = [];
    const cutting: PlayerAgent = {
      kind: 'player',
      info: explained.info,
      start(start) {
        const decide = explained.start(start);
        return (observation) => {
          const cut = observation.legalActions.length > 1 ? { ...observation, legalActions: [observation.legalActions[0]!] } : observation;
          const decision = decide(cut);
          if (cut !== observation) took.push(decision.explanation);
          return decision.action;
        };
      },
    };
    const team = (seed: number) => ({ packed: generateTeam(RANDOM, seed4(seed)), source: { kind: 'generated' as const, seed: seed4(seed) } });
    const record = playGame({
      format: RANDOM,
      seed: seed4(BATTLE_SEED + 2),
      teams: { p1: team(TEAM_SEED + 4), p2: team(TEAM_SEED + 5) },
      agents: { p1: cutting, p2: movesFirst },
      agentSeeds: { p1: 1, p2: 2 },
      provenance: PROVENANCE,
    });
    expect(record.compromised).toBeNull();
    expect(took.length).toBeGreaterThan(0);
    for (const explanation of took) {
      expect(explanation.took === 'only-action' || explanation.took === 'first-listed').toBe(true);
      expect(explanation).toMatchObject(noBeliefsDrawn);
    }
    expect(took.some((e) => e.took === 'only-action')).toBe(true);
  });

  it('will not start outside gen9randombattle', () => {
    const agent = lookAheadExplained(suiteTable());
    const start = { format: toFormatId('gen9ou'), seed: 1 } as unknown as GameStart;
    expect(() => agent.start(start)).toThrow(/gen9randombattle/);
  });
});
