// S2-24: the belief-max-damage agent, and the same rule with different knowledge (test 13, first half).
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { Action, GameStart, LegalAction, PlayerObservation, SideId } from '@battlelens/core';
import { playGame } from '@battlelens/arena';
import type { GameRecord, OracleAgent, OracleObservation } from '@battlelens/arena';
import { movesFirst } from '@battlelens/agents';
import { oracleMaxDamage } from '@battlelens/oracle-agents';
import { damageRolls } from '@battlelens/calc-adapter';
import type { DamageRolls } from '@battlelens/calc-adapter';
import { create, generateTeam, moveInfo, truthOf } from '@battlelens/sim-adapter';
import { seed4, tierSize } from '@battlelens/testkit';
import { createPlayerView } from '@battlelens/player-view';
import type { PlayerView, TrackedPokemon } from '@battlelens/player-view';
import { readFileSync } from 'node:fs';
import { beliefsOf, makeSetTable, parseSetTable } from '@battlelens/beliefs';
import type { Belief, PokemonSet, SetTable, TableSet } from '@battlelens/beliefs';
import { beliefMaxDamage, beliefMaxDamageExplained, decideByDamage, defendersOf } from '../src/index.js';

const RANDOM = toFormatId('gen9randombattle');
const PROVENANCE = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: {},
};
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const packedOf = (seed: number): string => generateTeam(RANDOM, seed4(seed));
const team = (seed: number) => ({ packed: packedOf(seed), source: { kind: 'generated' as const, seed: seed4(seed) } });

function play(battle: number, teamSeeds: Readonly<Record<SideId, number>>, agents: Parameters<typeof playGame>[0]['agents']): GameRecord {
  return playGame({
    format: RANDOM,
    seed: seed4(battle),
    teams: { p1: team(teamSeeds.p1), p2: team(teamSeeds.p2) },
    agents,
    agentSeeds: { p1: 1, p2: 2 },
    provenance: PROVENANCE,
  });
}

/** A table of exactly the sets of the given teams, built from what the simulator created (no set is written by hand). */
function tableOf(teamSeeds: readonly number[], battle: number): SetTable {
  const species: Record<string, TableSet[]> = {};
  for (const seed of teamSeeds) {
    const packed = packedOf(seed);
    const truth = truthOf(create({ format: RANDOM, seed: seed4(battle), teams: { p1: packed, p2: packed } })).sides.p1.team;
    for (const pokemon of truth) {
      const c = pokemon.created;
      (species[pokemon.species] ??= []).push({
        moves: [...c.moves].sort(byCodeUnit),
        item: c.item,
        ability: c.ability,
        teraType: c.teraType,
        level: c.level,
        evs: c.evs,
        ivs: c.ivs,
        nature: c.nature,
        count: 1,
      });
    }
  }
  return makeSetTable({ format: RANDOM, simulator: 'test', teams: teamSeeds.length, firstSeed: teamSeeds[0] ?? 0, species });
}

const EMPTY_TABLE = makeSetTable({ format: RANDOM, simulator: 'test', teams: 0, firstSeed: 0, species: {} });

/** The causes a difference between the rule with the true set and oracle-max-damage is put down to, in the order they are tried. */
const CAUSES = [
  'own-transformed',
  'opposing-transformed',
  'hp-fraction',
  'volatile',
  'forme',
  'unexplained',
] as const;
type Cause = (typeof CAUSES)[number];

/** Moves whose damage depends on the HP of the user or of the target. */
const HP_MOVES: ReadonlySet<string> = new Set([
  'eruption', 'waterspout', 'dragonenergy', 'flail', 'reversal', 'brine', 'hardpress', 'crushgrip', 'wringout',
  'naturesmadness', 'superfang', 'ruination', 'finalgambit', 'endeavor', 'counter', 'mirrorcoat', 'metalburst',
]);

/** The volatiles the calculator reads (corrected mode) and `decideByDamage` hands it as `{}`: the ability switches and boosted stats. */
const DAMAGE_VOLATILES: ReadonlySet<string> = new Set(['flashfire', 'slowstart', 'unburden', 'protosynthesis', 'quarkdrive']);

interface Difference {
  readonly battle: number;
  readonly turn: number;
  readonly own: {
    readonly species: string;
    readonly firstSpecies: string;
    readonly transformed: boolean;
    readonly volatiles: readonly string[];
    readonly effects: readonly string[];
  };
  readonly opposing: {
    readonly species: string;
    readonly firstSpecies: string;
    readonly truthSpecies: string;
    readonly transformed: boolean;
    readonly volatiles: readonly string[];
    readonly effects: readonly string[];
  };
  readonly oracleAction: Action;
  readonly ruleAction: Action;
  readonly moves: readonly { readonly slot: number; readonly id: string; readonly mean: number | null }[];
  /** The oracle's score for each damaging move (null for a status move), by the same query the oracle makes. */
  readonly oracleScores: readonly { readonly slot: number; readonly id: string; readonly score: number | null }[];
  readonly hp: { readonly tracked: number; readonly truthHp: number; readonly truthMaxHp: number };
  readonly cause: Cause;
}

type Facts = Omit<Difference, 'cause'>;

/** Deterministic: the first cause in CAUSES whose condition the recorded facts meet. */
function causeOf(f: Facts): Cause {
  if (f.own.transformed) return 'own-transformed';
  if (f.opposing.transformed) return 'opposing-transformed';
  const differing = f.moves.filter((m) => m.slot === slotOf(f.oracleAction) || m.slot === slotOf(f.ruleAction));
  const fraction = f.hp.truthHp !== f.hp.truthMaxHp;
  if (fraction && differing.some((m) => HP_MOVES.has(m.id))) return 'hp-fraction';
  if ([...f.own.volatiles, ...f.opposing.volatiles].some((v) => DAMAGE_VOLATILES.has(v))) return 'volatile';
  if (f.opposing.species !== f.opposing.truthSpecies || f.own.species !== f.own.firstSpecies) return 'forme';
  return 'unexplained';
}

const slotOf = (a: Action): number => (a.kind === 'default' ? 0 : a.slot);

const meanOf = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;
/** The oracle's score: the exact mean of the rolls; a multi-hit move: the sum of the means of its hits. */
const scoreOf = (rolls: DamageRolls): number => (rolls.kind === 'single' ? meanOf(rolls.rolls) : rolls.hits.reduce((sum, hit) => sum + meanOf(hit), 0));

type MoveAction = Extract<LegalAction, { kind: 'move' }>;

interface Run {
  compared: number;
  agreed: number;
  differences: Difference[];
}

function run(games: number): { run: Run; compromised: unknown[] } {
  const result: Run = { compared: 0, agreed: 0, differences: [] };
  const compromised: unknown[] = [];
  for (let g = 0; g < games; g++) {
    const battle = 100 + g;
    const checking: OracleAgent = {
      kind: 'oracle',
      info: oracleMaxDamage.info,
      start(game: GameStart) {
        const decideOracle = oracleMaxDamage.start(game);
        const ownView = createPlayerView(game);
        return (observation: OracleObservation): Action => {
          const answer = decideOracle(observation);
          // The view is handed every observation, so its tracker sees every line.
          const asPlayer: PlayerObservation = {
            format: observation.format,
            side: observation.side,
            request: observation.request,
            legalActions: observation.legalActions,
            newLines: observation.newLines,
            refused: null,
          };
          const view: PlayerView = ownView(asPlayer);
          const plain = view.legalActions.filter((a): a is MoveAction => a.kind === 'move' && a.modifier === undefined);
          if (view.requestKind !== 'move' || plain.length < 2) return answer;
          const other: SideId = observation.side === 'p1' ? 'p2' : 'p1';
          const tracked: TrackedPokemon | null = view.tracked.sides[other].active;
          const ownTracked = view.tracked.sides[observation.side].active;
          const truthOther = observation.truth.sides[other].active;
          const truthOwn = observation.truth.sides[observation.side].active;
          if (tracked === null || ownTracked === null || truthOther === null || truthOwn === null) return answer;
          const trueBelief: Belief = {
            name: tracked.name,
            species: tracked.firstSpecies,
            fits: true,
            sets: [{ set: truthOther.created as PokemonSet, weight: 1 }],
          };
          const decided = decideByDamage(view, defendersOf(trueBelief, tracked));
          result.compared += 1;
          const same = JSON.stringify(decided.action) === JSON.stringify(answer);
          if (same) {
            result.agreed += 1;
            return answer;
          }
          // The oracle's score for each move, by the query it makes (truth for both sides, the truth's field).
          const oracleScores = decided.explanation.moves.map((m) => {
            if (moveInfo(RANDOM, m.id).category === 'Status') return { slot: m.slot, id: m.id, score: null };
            const rolls = damageRolls({
              attacker: { active: truthOwn, conditions: observation.truth.sides[observation.side].conditions },
              defender: { active: truthOther, conditions: observation.truth.sides[other].conditions },
              field: { weather: observation.truth.weather, terrain: observation.truth.terrain },
              move: m.id,
            });
            return { slot: m.slot, id: m.id, score: scoreOf(rolls) };
          });
          const facts: Facts = {
            battle,
            turn: view.tracked.turn,
            own: {
              species: ownTracked.species,
              firstSpecies: ownTracked.firstSpecies,
              transformed: truthOwn.transformed,
              volatiles: Object.keys(truthOwn.volatiles).sort(byCodeUnit),
              effects: ownTracked.effects.map((e) => e.id),
            },
            opposing: {
              species: tracked.species,
              firstSpecies: tracked.firstSpecies,
              truthSpecies: truthOther.species,
              transformed: truthOther.transformed,
              volatiles: Object.keys(truthOther.volatiles).sort(byCodeUnit),
              effects: tracked.effects.map((e) => e.id),
            },
            oracleAction: answer,
            ruleAction: decided.action,
            moves: decided.explanation.moves.map((m) => ({ slot: m.slot, id: m.id, mean: m.mean })),
            oracleScores,
            hp: { tracked: tracked.hp / tracked.maxHp, truthHp: truthOther.hp, truthMaxHp: truthOther.maxHp },
          };
          result.differences.push({ ...facts, cause: causeOf(facts) });
          return answer;
        };
      },
    };
    const record = play(battle, { p1: 2 * g, p2: 2 * g + 1 }, { p1: checking, p2: movesFirst });
    if (record.compromised !== null) compromised.push({ battle, ...record.compromised });
  }
  return { run: result, compromised };
}

/** Pinned at smoke size (6 games). */
const UNEXPLAINED = 0;

describe('belief-max-damage', () => {
  it('with the true set as its only belief, the rule agrees with oracle-max-damage', { timeout: 300_000 }, () => {
    const { run: r, compromised } = run(tierSize({ smoke: 6, full: 100 }));
    expect(compromised).toEqual([]);
    const agreement = r.agreed / r.compared;
    const counts = Object.fromEntries(CAUSES.map((c) => [c, r.differences.filter((d) => d.cause === c).length]));
    console.log(`same-rule: agreement ${agreement}, compared ${r.compared}, differences ${r.differences.length}, causes ${JSON.stringify(counts)}`);
    for (const d of r.differences.filter((x) => x.cause === 'unexplained')) console.log(`unexplained ${JSON.stringify(d)}`);
    expect(r.compared).toBeGreaterThan(0);
    expect(agreement).toBeGreaterThanOrEqual(0.95);
    expect(r.differences.filter((d) => d.cause === 'unexplained').length).toBe(UNEXPLAINED);
  });

  it('the agent names the table it was made from', () => {
    expect(beliefMaxDamage(EMPTY_TABLE).info).toEqual({
      id: 'belief-max-damage',
      version: '1',
      settings: {},
      datasets: [EMPTY_TABLE.id],
    });
  });

  it('will not start outside gen9randombattle', () => {
    expect(() => beliefMaxDamage(EMPTY_TABLE).start({ format: toFormatId('gen9ou'), side: 'p1', seed: 1 })).toThrow(/gen9randombattle/);
  });

  const truth = truthOf(create({ format: RANDOM, seed: seed4(0), teams: { p1: packedOf(3), p2: packedOf(4) } })).sides.p2.team;
  const created = truth[0]!.created as PokemonSet;
  const withItem = { ...created, item: 'leftovers', ability: 'pressure' };
  const asTracked = (over: Partial<TrackedPokemon>): TrackedPokemon => ({ name: 'x', ...over }) as TrackedPokemon;

  it('an item the view shows gone is no item in every guess', () => {
    const belief: Belief = {
      name: 'x',
      species: 'X',
      fits: true,
      sets: [
        { set: withItem, weight: 0.5 },
        { set: { ...withItem, item: 'lifeorb' }, weight: 0.5 },
      ],
    };
    const guesses = defendersOf(belief, asTracked({ item: { state: 'gone', id: 'leftovers', original: true }, ability: null }));
    expect(guesses.map((g) => g.item)).toEqual(['', '']);
    expect(guesses.map((g) => g.weight)).toEqual([0.5, 0.5]);
    expect(defendersOf(belief, asTracked({ item: { state: 'unseen' }, ability: null })).map((g) => g.item)).toEqual(['leftovers', 'lifeorb']);
    expect(defendersOf(belief, asTracked({ item: { state: 'held', id: 'choicescarf', original: false }, ability: null })).map((g) => g.item)).toEqual([
      'choicescarf',
      'choicescarf',
    ]);
  });

  it('an ability the view marks as not original is that one, and an original one keeps the set\'s id', () => {
    const belief: Belief = { name: 'x', species: 'X', fits: true, sets: [{ set: withItem, weight: 1 }] };
    expect(defendersOf(belief, asTracked({ item: { state: 'unseen' }, ability: { id: 'mummy', original: false } }))[0]!.ability).toBe('mummy');
    expect(defendersOf(belief, asTracked({ item: { state: 'unseen' }, ability: { id: 'asone', original: true } }))[0]!.ability).toBe('pressure');
  });

  it('As One, shown as asone and original, keeps the id of the set the table holds', () => {
    const suite = parseSetTable(JSON.parse(readFileSync(new URL('../../../fixtures/sets/gen9randombattle.json', import.meta.url), 'utf8')));
    for (const [species, id] of [['Calyrex-Ice', 'asoneglastrier'], ['Calyrex-Shadow', 'asonespectrier']] as const) {
      const set = suite.species[species]![0]!;
      expect(set.ability).toBe(id);
      const belief: Belief = { name: species, species, fits: true, sets: [{ set: set as PokemonSet, weight: 1 }] };
      const guesses = defendersOf(belief, asTracked({ item: { state: 'unseen' }, ability: { id: 'asone', original: true } }));
      expect(guesses.map((g) => g.ability)).toEqual([id]);
    }
  });

  it('with one set left its answer is decideByDamage with that set', { timeout: 60_000 }, () => {
    const seeds = { p1: 3, p2: 4 };
    const table = tableOf([seeds.p1, seeds.p2], 7);
    const explained = beliefMaxDamageExplained(table);
    let single = 0;
    let byRule = 0;
    let notFirst = 0;
    const watching = {
      kind: 'player' as const,
      info: explained.info,
      start(game: GameStart) {
        const decide = explained.start(game);
        const ownView = createPlayerView(game);
        return (observation: PlayerObservation): Action => {
          const answer = decide(observation);
          const now = ownView(observation);
          const target = now.tracked.sides[now.side === 'p1' ? 'p2' : 'p1'].active;
          if (answer.explanation.took === 'rule' && target !== null) {
            // The expected belief comes from the table and the view, not from the agent's own answer.
            const expected = beliefsOf(now, table).find((b) => b.name === target.name);
            expect(expected).toBeDefined();
            if (beliefsOf(now, table)[0]!.name !== target.name) notFirst += 1;
            expect(answer.explanation.belief?.name).toBe(target.name);
            expect(answer.explanation.belief).toEqual(expected);
            if (expected!.sets.length === 1) {
              single += 1;
              const decided = decideByDamage(now, defendersOf(expected!, target));
              expect(answer).toEqual({ action: decided.action, explanation: { ...decided.explanation, belief: expected } });
            }
            byRule += 1;
          } else {
            expect(answer.explanation.belief).toBeNull();
          }
          return answer.action;
        };
      },
    };
    const record = play(7, seeds, { p1: watching, p2: movesFirst });
    expect(record.compromised).toBeNull();
    expect(byRule).toBeGreaterThan(0);
    expect(single).toBeGreaterThan(0);
    // Some decisions are about a Pokémon that is not first of the opposing team, so the first belief would be the wrong one.
    expect(notFirst).toBeGreaterThan(0);
  });

  it('plays a game with the table of its opponent\'s team, not compromised', { timeout: 60_000 }, () => {
    const record = play(8, { p1: 5, p2: 6 }, { p1: beliefMaxDamage(tableOf([5, 6], 8)), p2: movesFirst });
    expect(record.compromised).toBeNull();
    expect(record.agents.p1.id).toBe('belief-max-damage');
  });
});
