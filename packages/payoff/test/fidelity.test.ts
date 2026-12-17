import { beforeAll, describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Seed, SideId } from '@battlelens/core';
import { playerObservation } from '@battlelens/arena';
import type { SideStream } from '@battlelens/arena';
import { createPlayerView } from '@battlelens/player-view';
import { create, generateTeam, isDeadEnd, playerLogOf, rebuild, requestOf, snapshot, statusOf, step, truthOf } from '@battlelens/sim-adapter';
import type { SimBattle } from '@battlelens/sim-adapter';
import { currentTier, mulberry32, randomActions, seed4, tierSize } from '@battlelens/testkit';
import { describeView } from '../src/describe.js';
import { classify, heroIdents, requestWithoutCounter, withoutClock } from './compare.js';

const FORMAT = toFormatId('gen9randombattle');
const LOOKING: SideId = 'p1';
const GAMES = tierSize({ smoke: 6, full: 60 });

function prngSeedOf(battle: SimBattle): Seed {
  const state = (JSON.parse(snapshot(battle)) as { prng: string }).prng;
  return toSeed(state.split(',').map(Number));
}

function reduced(line: string | undefined): string {
  if (line === undefined) return '(none)';
  const [, type, first] = line.split('|');
  return first === undefined ? `${type}` : `${type}|${first}`;
}

/** The first place, in key order, where two request objects differ: its path and the two values as JSON. */
function firstDifference(real: unknown, rebuilt: unknown, path: string): { path: string; real: string; rebuilt: string } {
  const here = { path: path === '' ? '(request)' : path, real: JSON.stringify(real) ?? 'undefined', rebuilt: JSON.stringify(rebuilt) ?? 'undefined' };
  if (JSON.stringify(real) === JSON.stringify(rebuilt)) return here;
  const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
  if (!isObject(real) || !isObject(rebuilt) || Array.isArray(real) !== Array.isArray(rebuilt)) return here;
  const keys = [...new Set([...Object.keys(real), ...Object.keys(rebuilt)])];
  for (const key of keys) {
    const child = Array.isArray(real) ? `${path}[${key}]` : path === '' ? key : `${path}.${key}`;
    if (JSON.stringify(real[key]) !== JSON.stringify(rebuilt[key])) return firstDifference(real[key], rebuilt[key], child);
  }
  return here;
}

interface Group {
  count: number;
  example: string;
}

interface Bucket {
  compared: number;
  identical: number;
}

interface Result {
  positions: number;
  compared: number;
  identical: number;
  leftOut: number;
  leftOutIllusion: number;
  setAside: Record<string, number>;
  requestDifferences: number;
  requestGroups: Record<string, Group>;
  game0: { compared: number; identical: number };
  errors: string[];
  groups: Record<string, Group>;
  byTurn: { upTo5: Bucket; upTo15: Bucket; after: Bucket };
}

function run(): Result {
  const result: Result = {
    positions: 0,
    compared: 0,
    identical: 0,
    leftOut: 0,
    leftOutIllusion: 0,
    setAside: {},
    requestDifferences: 0,
    requestGroups: {},
    game0: { compared: 0, identical: 0 },
    errors: [],
    groups: {},
    byTurn: { upTo5: { compared: 0, identical: 0 }, upTo15: { compared: 0, identical: 0 }, after: { compared: 0, identical: 0 } },
  };
  for (let game = 0; game < GAMES; game++) {
    const battle = create({
      format: FORMAT,
      seed: seed4(31000 + game),
      teams: { p1: generateTeam(FORMAT, seed4(32000 + game)), p2: generateTeam(FORMAT, seed4(33000 + game)) },
    });
    const random = mulberry32(4321 + game);
    const stream: SideStream = { handed: [] };
    const view = createPlayerView({ format: FORMAT, side: LOOKING, seed: 1 });
    while (!statusOf(battle).ended && statusOf(battle).turn < 100) {
      if (requestOf(battle, LOOKING) === null && requestOf(battle, 'p2') === null) break;
      const turn = statusOf(battle).turn;
      // The view is fed every decision point of the looking side, as in a played game.
      const seen = requestOf(battle, LOOKING) === null ? null : view(playerObservation(battle, FORMAT, LOOKING, stream, null));
      const actions = randomActions(battle, random);
      let stepped = false;
      if (seen !== null && seen.requestKind === 'move' && requestOf(battle, 'p2') !== null && !isDeadEnd(battle)) {
        const p2 = JSON.parse(requestOf(battle, 'p2') as string) as { teamPreview?: boolean; forceSwitch?: unknown; wait?: boolean; side: { pokemon: { ident: string }[] } };
        if (p2.teamPreview !== true && p2.forceSwitch === undefined && p2.wait !== true) {
          result.positions++;
          const where = `game ${game} turn ${turn}`;
          const foe = actions.p2;
          const tracked = seen.tracked.sides.p2.team.map((p) => p.name);
          const target = foe !== undefined && foe.kind === 'switch' ? p2.side.pokemon[foe.slot - 1]?.ident.replace(/^p2: /, '') : undefined;
          const trackedSide = seen.tracked.sides.p2;
          const shownActive = trackedSide.activeIndex === null ? undefined : trackedSide.team[trackedSide.activeIndex]?.name;
          if (target !== undefined && !tracked.includes(target)) {
            result.leftOut++;
          } else if (target !== undefined && target === shownActive && truthOf(battle).sides.p2.active?.illusion === target) {
            // The active Pokémon is an Illusion user shown as the Pokémon the opponent switches to, so the view takes
            // that one to be active already: the choice involves a Pokémon (the Illusion user) that has not appeared.
            result.leftOutIllusion++;
          } else {
            try {
              const truth = truthOf(battle).sides.p2.team;
              const sets = seen.tracked.sides.p2.team.map((p) => {
                const found = truth.find((x) => x.name === p.name);
                if (found === undefined) throw new Error(`no Pokemon named ${p.name} on p2`);
                return found.created;
              });
              const description = describeView(seen, sets, prngSeedOf(battle));
              const rebuilt = rebuild(description);
              const before = { real: playerLogOf(battle, LOOKING).length, rebuilt: playerLogOf(rebuilt, LOOKING).length };
              // A switch is a slot of the side's own order, which a rebuilt battle may order differently: the same Pokemon, by ident.
              const rebuiltActions = { ...actions };
              if (foe !== undefined && foe.kind === 'switch') {
                const rebuiltSlot = (JSON.parse(requestOf(rebuilt, 'p2') as string) as { side: { pokemon: { ident: string }[] } }).side.pokemon.findIndex(
                  (p) => p.ident === `p2: ${target}`,
                );
                if (rebuiltSlot < 0) throw new Error(`the rebuilt battle has no ${target} on p2`);
                rebuiltActions.p2 = { ...foe, slot: rebuiltSlot + 1 };
              }
              step(rebuilt, rebuiltActions);
              step(battle, actions);
              stepped = true;
              const want = withoutClock(playerLogOf(battle, LOOKING).slice(before.real));
              const got = withoutClock(playerLogOf(rebuilt, LOOKING).slice(before.rebuilt));
              const outcome = classify(want, got, heroIdents(description));
              result.compared++;
              const bucket = turn <= 5 ? result.byTurn.upTo5 : turn <= 15 ? result.byTurn.upTo15 : result.byTurn.after;
              bucket.compared++;
              if (game === 0) result.game0.compared++;
              if ('identical' in outcome) {
                result.identical++;
                bucket.identical++;
                if (game === 0) result.game0.identical++;
              } else if ('group' in outcome) {
                result.setAside[outcome.group] = (result.setAside[outcome.group] ?? 0) + 1;
              } else {
                const key = `real ${reduced(outcome.lines[0])} / rebuilt ${reduced(outcome.lines[1])}`;
                const group = (result.groups[key] ??= { count: 0, example: `${where}: ${outcome.unexplained}` });
                group.count++;
              }
              const wantRequest = requestWithoutCounter(battle, LOOKING);
              const gotRequest = requestWithoutCounter(rebuilt, LOOKING);
              if (JSON.stringify(wantRequest) !== JSON.stringify(gotRequest)) {
                result.requestDifferences++;
                const found = firstDifference(wantRequest, gotRequest, '');
                const group = (result.requestGroups[found.path.replace(/\[\d+\]/g, '[i]')] ??= {
                  count: 0,
                  example: `${where}: ${found.path} real ${found.real} / rebuilt ${found.rebuilt}`,
                });
                group.count++;
              }
            } catch (error) {
              result.errors.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        }
      }
      if (!stepped) step(battle, actions);
    }
  }
  return result;
}

describe('rebuild fidelity from a tracked view', () => {
  let result: Result;
  beforeAll(() => {
    result = run();
    const rate = result.compared === 0 ? 0 : (100 * result.identical) / result.compared;
    const pct = (b: Bucket) => (b.compared === 0 ? 'n/a' : `${((100 * b.identical) / b.compared).toFixed(1)}% of ${b.compared}`);
    const groups = Object.entries(result.groups).sort((a, b) => b[1].count - a[1].count);
    console.log(
      `view fidelity: ${result.positions} positions, ${result.compared} compared, ${result.identical} identical (${rate.toFixed(1)}%), ` +
        `game 0 ${result.game0.identical} of ${result.game0.compared}, left out ${result.leftOut} (+ ${result.leftOutIllusion} behind an Illusion), throws ${result.errors.length}, set aside ${JSON.stringify(result.setAside)}, request differences ${result.requestDifferences}, ` +
        `by turn: <=5 ${pct(result.byTurn.upTo5)}, <=15 ${pct(result.byTurn.upTo15)}, after ${pct(result.byTurn.after)}`,
    );
    for (const [key, g] of groups) console.log(`  group ${key}: ${g.count}, e.g. ${g.example}`);
    for (const [key, g] of Object.entries(result.requestGroups).sort((a, b) => b[1].count - a[1].count)) {
      console.log(`  request group ${key}: ${g.count}, e.g. ${g.example}`);
    }
    for (const e of result.errors.slice(0, 20)) console.log(`  error ${e}`);
  }, 600_000);

  it('no rebuild throws from a tracked view', { timeout: 600_000 }, () => {
    expect(result.errors).toEqual([]);
  });

  it("the turn as the side's stream shows it is identical in at least 85% of the positions compared", () => {
    expect(result.compared).toBeGreaterThan(0);
    if (currentTier() === 'full') expect(result.identical / result.compared).toBeGreaterThanOrEqual(0.85);
  });

  it('is reproducible: game 0 gives these numbers', () => {
    // The numbers change with any stand-in group fixed: update them in the same commit. The cap of a shown 99 at one below the
    // maximum HP took identical from 298 to 297: game 3 turn 29, a Dedenne's middle of range now rounds its damage line to 40, not 41.
    // The `activeTurns - 1` fallback for `activeMoveActions` (T01-1) took identical back to 298 and request differences from 17
    // to 16: game 3 turn 7, the opposing Munkidori's Fake Out now lands as it really did, instead of failing.
    expect(result.game0).toEqual({ compared: 73, identical: 64 });
    if (currentTier() === 'smoke') {
      expect([result.positions, result.compared, result.identical, result.leftOut, result.leftOutIllusion, result.errors.length, result.requestDifferences]).toEqual([
        367, 339, 298, 28, 0, 0, 16,
      ]);
    }
  });
});
