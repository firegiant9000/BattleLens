import { beforeAll, describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Seed, SideId } from '@battlelens/core';
import { create, rebuild, requestOf, snapshot, statusOf, step } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import { currentTier, describeTruth, mulberry32, randomActions, randomTeam, seed4, tierSize } from '@battlelens/testkit';
import { nextTurn } from './next-turn.js';

const RANDOM = toFormatId('gen9randombattle');
const LOOKING: SideId = 'p1';
const GAMES = tierSize({ smoke: 6, full: 60 });

function newBattle(game: number): SimBattle {
  return create({
    format: RANDOM,
    seed: seed4(9000 + game),
    teams: { p1: randomTeam(RANDOM, 2 * game + 800), p2: randomTeam(RANDOM, 2 * game + 801) },
  });
}

function moveRequest(battle: SimBattle, side: SideId): Record<string, unknown> | null {
  const text = requestOf(battle, side);
  if (text === null) return null;
  const request = JSON.parse(text) as Record<string, unknown>;
  return request['teamPreview'] !== true && request['forceSwitch'] === undefined && request['wait'] !== true ? request : null;
}

/** The state the four-number generator of a battle is in now, as a seed. */
function prngSeedOf(battle: SimBattle): Seed {
  const state = (JSON.parse(snapshot(battle)) as { prng: string }).prng;
  return toSeed(state.split(',').map(Number));
}

const statsOf = (request: Record<string, unknown>) =>
  (request['side'] as { pokemon: { ident: string; stats: unknown }[] }).pokemon.map((p) => ({ ident: p.ident, stats: p.stats }));

/** A log line reduced to its type and first argument: `|move|p1a: Snorlax|Splash|...` becomes `move|p1a: Snorlax`. */
function reduced(line: string | undefined): string {
  if (line === undefined) return '(none)';
  const [, type, first] = line.split('|');
  return first === undefined ? `${type}` : `${type}|${first}`;
}

interface Group {
  count: number;
  example: string;
}

interface Result {
  positions: number;
  identical: number;
  game0: { positions: number; identical: number };
  errors: string[];
  statMismatches: string[];
  groups: Record<string, Group>;
  setAside: Record<string, number>;
}

function run(): Result {
  const result: Result = { positions: 0, identical: 0, game0: { positions: 0, identical: 0 }, errors: [], statMismatches: [], groups: {}, setAside: {} };
  for (let game = 0; game < GAMES; game++) {
    const battle = newBattle(game);
    const random = mulberry32(game * 53 + 5);
    while (!statusOf(battle).ended && statusOf(battle).turn < 100) {
      const turn = statusOf(battle).turn;
      if (moveRequest(battle, 'p1') !== null && moveRequest(battle, 'p2') !== null) {
        const where = `game ${game} turn ${turn}`;
        result.positions++;
        if (game === 0) result.game0.positions++;
        try {
          const description = describeTruth(battle, LOOKING, prngSeedOf(battle));
          const rebuilt = rebuild(description);
          const want = statsOf(moveRequest(battle, LOOKING) as Record<string, unknown>);
          const got = statsOf(moveRequest(rebuilt, LOOKING) as Record<string, unknown>);
          if (JSON.stringify(want) !== JSON.stringify(got)) result.statMismatches.push(where);
          const outcome = nextTurn(battle, description, LOOKING, game, rebuilt);
          if ('identical' in outcome) {
            result.identical++;
            if (game === 0) result.game0.identical++;
          } else if ('group' in outcome) {
            // Set aside (a named line one log only): counted here, not as identical.
            result.setAside[outcome.group] = (result.setAside[outcome.group] ?? 0) + 1;
          } else {
            const key = outcome.lines === undefined ? 'request' : `real ${reduced(outcome.lines[0])} / rebuilt ${reduced(outcome.lines[1])}`;
            const group = (result.groups[key] ??= { count: 0, example: `${where}: ${outcome.unexplained}` });
            group.count++;
          }
        } catch (error) {
          result.errors.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      step(battle, randomActions(battle, random));
    }
  }
  return result;
}

describe('rebuild fidelity from ground truth', () => {
  let result: Result;
  beforeAll(() => {
    result = run();
    const rate = result.positions === 0 ? 0 : (100 * result.identical) / result.positions;
    const groups = Object.fromEntries(Object.entries(result.groups).map(([key, g]) => [key, g.count]));
    console.log(`fidelity: ${result.positions} positions, ${result.identical} identical (${rate.toFixed(1)}%), groups ${JSON.stringify(groups)}, set aside ${JSON.stringify(result.setAside)}`);
    for (const [key, g] of Object.entries(result.groups)) console.log(`  group ${key}: ${g.count}, e.g. ${g.example}`);
    for (const e of result.errors.slice(0, 20)) console.log(`  error ${e}`);
  }, 600_000);

  it('no rebuild throws, and no choice the real battle accepts is refused', { timeout: 600_000 }, () => {
    expect(result.errors).toEqual([]);
  });

  it("the looking side's rebuilt request shows the stats of its real request, at every position", () => {
    expect(result.statMismatches).toEqual([]);
  });

  it("the next turn's log is identical in at least 95% of the positions", () => {
    expect(result.positions).toBeGreaterThan(0);
    if (currentTier() === 'full') expect(result.identical / result.positions).toBeGreaterThanOrEqual(0.95);
  });

  it('is reproducible: game 0 gives these numbers', () => {
    expect(result.game0).toEqual({ positions: 53, identical: 53 });
    // The smoke tier's totals (the one set aside is a Palafin-Hero message); the full tier's are in decision 0041.
    if (currentTier() === 'smoke') expect({ positions: result.positions, identical: result.identical }).toEqual({ positions: 350, identical: 349 });
  });
});
