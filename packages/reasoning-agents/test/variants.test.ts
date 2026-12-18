// Test 5 of spec 7 (EXT-0070): the nine look-ahead variants share look-ahead's deciding function and differ only in rows and rule.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, GameStart, LegalAction, PlayerAgent, PlayerObservation } from '@battlelens/core';
import { playGame } from '@battlelens/arena';
import { movesFirst } from '@battlelens/agents';
import { moveCategory } from '@battlelens/calc-adapter';
import { LOOK_AHEAD_DEFAULTS } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import type { PlayerView } from '@battlelens/player-view';
import { generateTeam } from '@battlelens/sim-adapter';
import { seed4 } from '@battlelens/testkit';
import { ALL_ROWS, VARIANTS, lookAhead, lookAheadExplained, variantAgent, variantExplained, variantExplainedOf } from '../src/index.js';
import type { RowKinds, VariantExplanation } from '../src/index.js';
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
const BATTLE_SEED = 300;
const TEAM_SEED = 400;

const team = (seed: number) => ({ packed: generateTeam(RANDOM, seed4(seed)), source: { kind: 'generated' as const, seed: seed4(seed) } });

function play(g: number, p1: PlayerAgent) {
  return playGame({
    format: RANDOM,
    seed: seed4(BATTLE_SEED + g),
    teams: { p1: team(TEAM_SEED + 2 * g), p2: team(TEAM_SEED + 2 * g + 1) },
    agents: { p1, p2: movesFirst },
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

interface Position {
  readonly game: GameStart;
  readonly observation: PlayerObservation;
  readonly view: PlayerView;
}

/** The first request of game `g` as p1: the agent's own view of it is built from a fresh tracker. */
function firstRequest(g: number): Position {
  let game: GameStart | null = null;
  let observation: PlayerObservation | null = null;
  const recording: PlayerAgent = {
    kind: 'player',
    info: movesFirst.info,
    start(start) {
      game = start;
      const decide = movesFirst.start(start);
      return (seen) => {
        observation ??= seen;
        return decide(seen);
      };
    },
  };
  play(g, recording);
  if (game === null || observation === null) throw new Error('no request was seen');
  return { game, observation, view: createPlayerView(game)(observation) };
}

const idOf = (view: PlayerView, a: LegalAction & { kind: 'move' }): string => view.activeRequest!.moves[a.slot - 1]!.id;
const isStatus = (view: PlayerView, a: LegalAction): boolean => a.kind === 'move' && moveCategory(idOf(view, a)) === 'Status';

/** Position with a damaging move, a status move, a switch and a Terastallizing form listed. */
function named(): Position {
  for (let g = 0; g < 60; g++) {
    const position = firstRequest(g);
    const { view } = position;
    const moves = view.legalActions.filter((a): a is LegalAction & { kind: 'move' } => a.kind === 'move' && a.modifier === undefined);
    const hasTera = view.legalActions.some((a) => a.kind === 'move' && a.modifier === 'terastallize');
    const hasSwitch = view.legalActions.some((a) => a.kind === 'switch');
    if (view.requestKind === 'move' && hasTera && hasSwitch && moves.some((a) => isStatus(view, a)) && moves.some((a) => !isStatus(view, a))) {
      return position;
    }
  }
  throw new Error('no position with all kinds of row in 60 games');
}

/** The spec's words, applied to the whole list of legal actions. */
function expectedRows(view: PlayerView, kinds: RowKinds): Action[] {
  return view.legalActions
    .filter((a) => {
      if (a.kind === 'switch') return kinds.switches;
      if (a.kind !== 'move') return false;
      if (a.modifier !== undefined && !(a.modifier === 'terastallize' && kinds.tera)) return false;
      return kinds.status || !isStatus(view, a);
    })
    .map(plain);
}

const decide = (agentId: string, position: Position, observation = position.observation): VariantExplanation & { action: Action } => {
  const spec = VARIANTS.find((v) => v.id === agentId)!;
  const decision = variantExplainedOf(spec, suiteTable()).start(position.game)(observation);
  return { ...decision.explanation, action: decision.action };
};

describe('the nine look-ahead variants', () => {
  it('the ten ids are all different, and the nine are agents of version 1 naming their rows and rule', () => {
    const table = suiteTable();
    const ids = [...VARIANTS.map((v) => v.id), lookAhead(table).info.id];
    expect(new Set(ids).size).toBe(10);
    expect(VARIANTS).toHaveLength(9);
    for (const spec of VARIANTS) {
      const info = variantAgent(spec.id, table).info;
      expect(info.id).toBe(spec.id);
      expect(info.version).toBe('1');
      expect(info.datasets).toEqual([table.id]);
      expect(info.settings).toEqual({
        k: 8,
        score: 'hp-and-fainted',
        rule: spec.rule,
        rows: { moves: true, status: spec.rows.status, switches: spec.rows.switches, tera: spec.rows.tera },
      });
    }
    // the table of 6.5, id by id
    const byId = Object.fromEntries(VARIANTS.map((v) => [v.id, `${+v.rows.status}${+v.rows.switches}${+v.rows.tera} ${v.rule}`]));
    expect(byId).toEqual({
      'table-only': '000 half-and-half',
      'table-status': '100 half-and-half',
      'table-switch': '010 half-and-half',
      'table-tera': '001 half-and-half',
      'table-status-switch': '110 half-and-half',
      'table-status-tera': '101 half-and-half',
      'table-switch-tera': '011 half-and-half',
      'table-only-mean': '000 mean',
      'look-ahead-mean': '111 mean',
    });
    expect(() => variantAgent('look-ahead', table)).toThrow(TypeError);
  });

  it('refuses a bad k, score or rule', () => {
    const table = suiteTable();
    const bad = (settings: object) => () => variantExplained('x', table, { ...LOOK_AHEAD_DEFAULTS, rows: ALL_ROWS, ...settings }, {});
    expect(bad({ k: 0 })).toThrow(TypeError);
    expect(bad({ score: 'nonsense' })).toThrow(TypeError);
    expect(bad({ rule: 'toString' })).toThrow(TypeError);
  });

  it('for a named position each variant has look-ahead rows less the kinds it leaves out, and look-ahead columns', { timeout: 600_000 }, () => {
    const position = named();
    const reference = lookAheadExplained(suiteTable()).start(position.game)(position.observation).explanation;
    expect(reference.took).toBe('table');
    const lookRows = reference.table!.rows;
    expect(lookRows).toEqual(position.view.legalActions.map(plain));
    for (const spec of VARIANTS) {
      const got = decide(spec.id, position);
      expect(got.took, spec.id).toBe('table');
      const rows = expectedRows(position.view, spec.rows);
      expect(got.table!.rows, spec.id).toEqual(rows);
      expect(rows.length, spec.id).toBeGreaterThan(1);
      const all = spec.rows.status && spec.rows.switches && spec.rows.tera;
      if (all) expect(rows).toEqual(lookRows);
      else expect(rows.length, spec.id).toBeLessThan(lookRows.length);
      // the same samples are drawn, so the columns are look-ahead's, and a kept row's cells are look-ahead's cells
      expect(got.samples, spec.id).toEqual(reference.samples);
      got.table!.samples.forEach((sample, s) => {
        const base = reference.table!.samples[s]!;
        expect(sample.columns, spec.id).toEqual(base.columns);
        rows.forEach((row, r) => {
          const at = lookRows.findIndex((x) => JSON.stringify(x) === JSON.stringify(row));
          expect(at, spec.id).toBeGreaterThanOrEqual(0);
          expect(sample.cells[r], spec.id).toEqual(base.cells[at]);
        });
      });
      expect(got.table!.rows).toContainEqual(got.action);
    }
  });

  it('the shared function with all three kinds and half-and-half plays look-ahead pinned game', { timeout: 300_000 }, () => {
    const settings = { ...LOOK_AHEAD_DEFAULTS, k: 1 };
    const shared = variantExplained('look-ahead', suiteTable(), { ...settings, rows: ALL_ROWS }, {
      k: settings.k,
      score: settings.score,
      rule: settings.rule,
    });
    const agent: PlayerAgent = {
      kind: 'player',
      info: shared.info,
      start(game) {
        const decideOne = shared.start(game);
        return (observation) => decideOne(observation).action;
      },
    };
    // the hash pinned in agents.test.ts for look-ahead with k 1, game 0
    expect(play(0, agent).logHash).toBe('9fbf1e8c1471f4962a66d6d4cf433c3fb3e21a222084f0eabdf00658c3de5867');
  });

  describe('a position that keeps one row, or none', () => {
    const position = named();
    const { view } = position;
    const plainMoves = view.legalActions.filter((a): a is LegalAction & { kind: 'move' } => a.kind === 'move' && a.modifier === undefined);
    const damaging = plainMoves.find((a) => !isStatus(view, a))!;
    const status = plainMoves.find((a) => isStatus(view, a))!;
    const switches = view.legalActions.filter((a) => a.kind === 'switch');
    const tera = (a: LegalAction & { kind: 'move' }): LegalAction => ({ kind: 'move', slot: a.slot, modifier: 'terastallize' });
    const cut = (legalActions: LegalAction[]): PlayerObservation => ({ ...position.observation, legalActions });

    it('one row kept: the variant plays it and builds no table', { timeout: 120_000 }, () => {
      const observation = cut([switches[0]!, status, tera(status), damaging, tera(damaging), switches[1]!]);
      const got = decide('table-only', position, observation);
      expect(got.took).toBe('one-row');
      expect(got.action).toEqual(plain(damaging));
      expect(got).toMatchObject({ table: null, scores: null, row: null, samples: null, beliefs: null });
      // with Tera it keeps two rows, so it builds a table
      expect(decide('table-tera', position, observation).took).toBe('table');
    });

    it('none kept: the first listed move without Terastallization, or the first listed action', { timeout: 120_000 }, () => {
      const withMove = cut([switches[0]!, tera(status), status, switches[1]!]);
      const gotMove = decide('table-only', position, withMove);
      expect(gotMove.took).toBe('no-row');
      expect(gotMove.action).toEqual(plain(status));
      expect(gotMove.table).toBeNull();

      const onlySwitches = cut([switches[1]!, switches[0]!]);
      const gotSwitch = decide('table-status', position, onlySwitches);
      expect(gotSwitch.took).toBe('no-row');
      expect(gotSwitch.action).toEqual(plain(switches[1]!));

      const onlyTera = cut([switches[1]!, tera(damaging), switches[0]!]);
      const gotTera = decide('table-only', position, onlyTera);
      expect(gotTera.took).toBe('no-row');
      expect(gotTera.action).toEqual(plain(switches[1]!));
    });
  });
});
