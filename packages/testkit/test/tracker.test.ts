// S0-10: the tracker, built from one player's protocol lines, against the simulator's ground truth. A port
// of round 2's h_observable with seeded random play. Acceptance: all seven checks at 100% and no errors.
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { create, generateTeam, playerLogOf, statusOf, step, truthOf } from '@battlelens/sim-adapter';
import { createTracker, feed, viewOf } from '@battlelens/tracker';
import {
  TRACKER_CHECKS,
  fixtureTeam,
  mulberry32,
  randomActions,
  randomTeam,
  runTrackerGame,
  seed4,
  tierSize,
  trackerMismatches,
} from '../src/index.js';
import type { TrackerCheck, TrackerGameResult } from '../src/index.js';

const OU = toFormatId('gen9ou');
const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');

interface Sample {
  readonly name: string;
  readonly format: FormatId;
  readonly games: number;
  /** Game numbers to play instead of 0 to games - 1. */
  readonly numbers?: readonly number[];
  readonly teams: (g: number) => { p1: string; p2: string };
}

const SAMPLES: readonly Sample[] = [
  {
    name: 'random battle',
    format: RANDOM,
    games: tierSize({ smoke: 15, full: 60 }),
    teams: (g) => ({ p1: randomTeam(RANDOM, 90000 + 2 * g), p2: randomTeam(RANDOM, 90001 + 2 * g) }),
  },
  {
    // Games found by a scan of 650: Trick Room is set in 108, 327, 553 and 594 (the field effects check is
    // not exercised in the smoke or the full sample), and 485 holds a trapped Pokémon (Shadow Tag).
    name: 'random battle, seeded games',
    format: RANDOM,
    games: 5,
    numbers: [108, 327, 485, 553, 594],
    teams: (g) => ({ p1: randomTeam(RANDOM, 90000 + 2 * g), p2: randomTeam(RANDOM, 90001 + 2 * g) }),
  },
  {
    // The team of seed 22 holds an Imposter Ditto, so the transformedInto check has something to get wrong.
    name: 'random battle, Imposter Ditto',
    format: RANDOM,
    games: 6,
    teams: () => ({ p1: generateTeam(RANDOM, seed4(22)), p2: generateTeam(RANDOM, seed4(1022)) }),
  },
  {
    name: 'ou',
    format: OU,
    games: tierSize({ smoke: 10, full: 20 }),
    teams: () => ({ p1: fixtureTeam('OU_A'), p2: fixtureTeam('OU_B') }),
  },
  {
    name: 'national dex ag',
    format: ND_AG,
    games: tierSize({ smoke: 10, full: 20 }),
    teams: () => ({ p1: fixtureTeam('ND_A'), p2: fixtureTeam('ND_B') }),
  },
];

// The tracker is fed p1's stream in even games and p2's in odd games, so both streams are followed.
const playGame = (sample: Sample, g: number): TrackerGameResult =>
  runTrackerGame({
    format: sample.format,
    teams: sample.teams(g),
    seedNumber: 61000 + g,
    own: g % 2 === 0 ? 'p1' : 'p2',
  });

// Each format's games are played once and shared between the tests.
const memo = new Map<string, TrackerGameResult[]>();
function gamesOf(sample: Sample): TrackerGameResult[] {
  let games = memo.get(sample.name);
  if (!games) {
    games = Array.from({ length: sample.games }, (_, i) => playGame(sample, sample.numbers?.[i] ?? i));
    memo.set(sample.name, games);
  }
  return games;
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

function checkTotals(games: readonly TrackerGameResult[]): Record<TrackerCheck, { passed: number; exercised: number }> {
  const out = {} as Record<TrackerCheck, { passed: number; exercised: number }>;
  for (const check of TRACKER_CHECKS) {
    out[check] = {
      passed: sum(games.map((game) => game.record.compared - game.record.mismatches.filter((m) => m.check === check).length)),
      exercised: sum(games.map((game) => game.record.exercised[check])),
    };
  }
  return out;
}

describe('S0-10: the tracker against the simulator, seeded random play', () => {
  it.each(SAMPLES)('$name: every check holds at every compared decision point', { timeout: 600_000 }, (sample) => {
    const games = gamesOf(sample);
    const records = games.map((game) => game.record);
    const compared = sum(records.map((r) => r.compared));
    const totals = checkTotals(games);
    console.log(
      `S0-10 ${sample.name}: games ${games.length}, ended ${records.filter((r) => r.ended).length}, ` +
        `mean turns ${(sum(records.map((r) => r.turns)) / games.length).toFixed(1)}, ` +
        `lines ${sum(records.map((r) => r.lines))}, compared ${compared}, ` +
        `passed ${TRACKER_CHECKS.map((c) => `${c} ${totals[c].passed}`).join(', ')}, ` +
        `exercised ${TRACKER_CHECKS.map((c) => `${c} ${totals[c].exercised}`).join(', ')}, ` +
        // With an Illusion user on the opposing team the move check is made against that whole team.
        `move check at team level ${sum(records.map((r) => r.teamLevelMoves))} ` +
        `(in ${records.filter((r) => r.teamLevelMoves > 0).length} games)`,
    );

    expect(games.flatMap((game, g) => game.errors.map((e) => `game ${g}: ${e.message}`))).toEqual([]);
    expect(
      records.flatMap((r, g) => r.mismatches.map((m) => `game ${g} turn ${m.turn}: ${m.check}: ${m.detail}`)),
    ).toEqual([]);
    expect(compared).toBeGreaterThan(0);
    for (const check of TRACKER_CHECKS) expect(totals[check].passed, check).toBe(compared);
  });

  it('every check had something to get wrong somewhere in the random battle samples', { timeout: 600_000 }, () => {
    const randomGames = SAMPLES.filter((sample) => sample.format === RANDOM).flatMap((sample) => gamesOf(sample));
    for (const [check, { exercised }] of Object.entries(checkTotals(randomGames))) {
      expect(exercised, check).toBeGreaterThan(0);
    }
  });

  it('the seeded games exercise the field effects and effects checks, so a reseed cannot drop them', { timeout: 600_000 }, () => {
    const seeded = checkTotals(gamesOf(SAMPLES[1]!));
    expect(seeded.fieldEffects.exercised).toBeGreaterThan(0);
    expect(seeded.effects.exercised).toBeGreaterThan(0);
  });

  it('is reproducible: Random Battle game 0 gives these numbers', { timeout: 120_000 }, () => {
    const { record, errors } = playGame(SAMPLES[0]!, 0);
    expect(errors).toEqual([]);
    const { ended, turns, decisions, lines, compared } = record;
    expect({ ended, turns, decisions, lines, compared }).toEqual({
      ended: true,
      turns: 45,
      decisions: 52,
      lines: 479,
      compared: 46,
    });
  });

  it('the driver records the mismatches of a tracker fed the other side\'s stream', { timeout: 120_000 }, () => {
    // The pass counts above are the compared positions less the recorded mismatches, so this shows
    // that a tracker that is wrong does not come out at 100%.
    const sample = SAMPLES[0]!;
    const { record, errors } = runTrackerGame({
      format: sample.format,
      teams: sample.teams(0),
      seedNumber: 61000,
      own: 'p1',
      feedFrom: 'p2',
    });
    expect(errors).toEqual([]);
    expect(record.compared).toBe(46);
    const ownHp = record.mismatches.filter((m) => m.check === 'ownHp');
    expect(ownHp.length).toBeGreaterThan(0);
    expect(ownHp.length).toBeLessThanOrEqual(record.compared);
    expect(checkTotals([{ record, errors }]).ownHp.passed).toBe(record.compared - ownHp.length);
    expect(ownHp[0]).toMatchObject({ check: 'ownHp', turn: 1, decision: 0 });
  });

  it('a tracker fed the other side\'s stream fails own HP', { timeout: 120_000 }, () => {
    // p2's stream shows p1's HP as a fraction of 100, so the exact own HP of p1 cannot match.
    for (let g = 0; g < 20; g++) {
      const sample = SAMPLES[0]!;
      const battle = create({ format: RANDOM, seed: seed4(61000 + g), teams: sample.teams(g) });
      const random = mulberry32((61000 + g) * 31 + 7);
      // The first decision point with both actives alive is after team preview and the leads.
      let truth = truthOf(battle);
      while (!truth.sides.p1.active || !truth.sides.p2.active) {
        step(battle, randomActions(battle, random));
        truth = truthOf(battle);
      }
      expect(statusOf(battle).ended).toBe(false);
      if (truth.sides.p1.active.maxHp === 100) continue; // a true maximum of 100 would hide the fault
      const p1Tracker = createTracker();
      const p2Tracker = createTracker();
      feed(p1Tracker, playerLogOf(battle, 'p1'));
      feed(p2Tracker, playerLogOf(battle, 'p2'));
      expect(trackerMismatches(viewOf(p1Tracker), truth, 'p1')).toEqual([]);
      const wrong = trackerMismatches(viewOf(p2Tracker), truth, 'p1');
      expect((wrong ?? []).map((m) => m.check)).toContain('ownHp');
      return;
    }
    throw new Error('no game with an own maximum other than 100');
  });
});
