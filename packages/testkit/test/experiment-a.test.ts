// Port of round-2 Experiment A (exp/a_formats.js): one simulator interface drives several formats,
// and format rules differ where they should. Expected values are those captured in round 2's
// out_a.txt on the same pinned simulator.
import { describe, expect, it } from 'vitest';
import { toFormatId, toSeed } from '@battlelens/core';
import type { Action, FormatId, SideId } from '@battlelens/core';
import {
  create,
  importTeam,
  leadWith,
  legalActions,
  logOf,
  statusOf,
  step,
  teamSize,
  validateTeam,
} from '@battlelens/sim-adapter';
import { FIXTURE_TEAM_IDS, fixtureTeam, randomActions, randomPlayout, randomTeam, tierSize } from '../src/index.js';
import type { FixtureTeamId } from '../src/index.js';

const OU = toFormatId('gen9ou');
const ND = toFormatId('gen9nationaldex');
const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');

const DEFAULT: Action = { kind: 'default' };

describe('A1: team legality differs by format', () => {
  /** `null` is a legal team; otherwise the number of problems and the first one. */
  type Verdict = null | readonly [count: number, first: string];

  const expected: Record<string, Record<FixtureTeamId, Verdict>> = {
    gen9ou: {
      OU_A: null,
      OU_B: null,
      ND_A: [4, 'Charizard (Charizard-Mega-Y) does not exist in Gen 9.'],
      ND_B: [8, 'Ogerpon (Ogerpon-Hearthflame) is tagged Uber, which is banned.'],
    },
    gen9nationaldex: {
      OU_A: [1, 'Dragapult is tagged ND Uber, which is banned.'],
      OU_B: null,
      ND_A: null,
      ND_B: [1, 'Ogerpon (Ogerpon-Hearthflame) is tagged ND Uber, which is banned.'],
    },
    gen9nationaldexag: { OU_A: null, OU_B: null, ND_A: null, ND_B: null },
    gen9nationaldexmonotype: {
      OU_A: [5, "Great Tusk's item Booster Energy is banned."],
      OU_B: [2, "Raging Bolt's item Booster Energy is banned."],
      ND_A: null,
      ND_B: [2, 'Ogerpon-Hearthflame is banned.'],
    },
    gen9monotype: {
      OU_A: [4, "Great Tusk's item Booster Energy is banned."],
      OU_B: [2, "Raging Bolt's item Booster Energy is banned."],
      ND_A: [4, 'Charizard (Charizard-Mega-Y) does not exist in Gen 9.'],
      ND_B: [8, 'Scizor (Scizor-Mega) does not exist in Gen 9.'],
    },
  };

  for (const [format, verdicts] of Object.entries(expected)) {
    it.each(FIXTURE_TEAM_IDS)(`${format}: %s is judged as in round 2`, (id) => {
      const problems = validateTeam(toFormatId(format), fixtureTeam(id));
      const verdict: Verdict = problems.length === 0 ? null : [problems.length, problems[0] ?? ''];
      expect(verdict).toEqual(verdicts[id]);
    });
  }
});

describe('A2: gimmicks offered at the first move request differ by format', () => {
  interface Flags {
    mega: number;
    z: number;
    tera: number;
    megaOrZHolderWithTera: number;
  }

  /** Leads with each team member in turn, in a fresh battle, and counts what its first request offers. */
  function gimmicks(format: FormatId, a: string, b: string): Record<SideId, Flags> {
    const count = (side: SideId, own: string, other: string): Flags => {
      const flags: Flags = { mega: 0, z: 0, tera: 0, megaOrZHolderWithTera: 0 };
      for (let lead = 0; lead < teamSize(own); lead++) {
        const reordered = leadWith(own, lead);
        const teams = side === 'p1' ? { p1: reordered, p2: other } : { p1: other, p2: reordered };
        const battle = create({ format, seed: toSeed([11, 22, 33, 44]), teams });
        step(battle, { p1: DEFAULT, p2: DEFAULT });
        const offered = new Set(
          legalActions(battle, side, 'omniscient').map((action) => (action.kind === 'move' ? action.modifier : undefined)),
        );
        if (offered.has('mega')) flags.mega++;
        if (offered.has('zmove')) flags.z++;
        if (offered.has('terastallize')) flags.tera++;
        if ((offered.has('mega') || offered.has('zmove')) && offered.has('terastallize')) flags.megaOrZHolderWithTera++;
      }
      return flags;
    };
    return { p1: count('p1', a, b), p2: count('p2', b, a) };
  }

  it('gen9ou offers Tera to all six and never Mega or Z', () => {
    const teraOnly: Flags = { mega: 0, z: 0, tera: 6, megaOrZHolderWithTera: 0 };
    expect(gimmicks(OU, fixtureTeam('OU_A'), fixtureTeam('OU_B'))).toEqual({ p1: teraOnly, p2: teraOnly });
  });

  it('gen9nationaldexag offers one Mega, one Z and four Tera per team, and never Tera to a Mega Stone or Z-Crystal holder', () => {
    const mixed: Flags = { mega: 1, z: 1, tera: 4, megaOrZHolderWithTera: 0 };
    expect(gimmicks(ND_AG, fixtureTeam('ND_A'), fixtureTeam('ND_B'))).toEqual({ p1: mixed, p2: mixed });
  });
});

describe('A3: one scripted battle uses Mega, Tera and Z', () => {
  it('shows all three in the log and withdraws Mega and Z after use', () => {
    const battle = create({
      format: ND_AG,
      seed: toSeed([5, 6, 7, 8]),
      teams: { p1: fixtureTeam('ND_A'), p2: fixtureTeam('ND_B') },
    });
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    // Turn 1: Charizard Mega Evolves and uses Roost; Ogerpon Terastallizes and uses Swords Dance.
    step(battle, {
      p1: { kind: 'move', slot: 4, modifier: 'mega' },
      p2: { kind: 'move', slot: 3, modifier: 'terastallize' },
    });
    // Turn 2: Landorus-Therian comes in; Ogerpon sets up again.
    step(battle, { p1: { kind: 'switch', slot: 2 }, p2: { kind: 'move', slot: 3 } });
    // Turn 3: Landorus-Therian uses its Z-Move, through Fly.
    const zMoves = legalActions(battle, 'p1', 'omniscient').filter((a) => a.kind === 'move' && a.modifier === 'zmove');
    expect(zMoves).toEqual([{ kind: 'move', slot: 2, modifier: 'zmove' }]);
    step(battle, { p1: { kind: 'move', slot: 2, modifier: 'zmove' }, p2: { kind: 'move', slot: 3 } });

    const log = logOf(battle).join('\n');
    expect(log).toMatch(/\|-mega\|p1a: Charizard/);
    expect(log).toMatch(/\|-terastallize\|p2a: Ogerpon/);
    expect(log).toMatch(/\|-zpower\|p1a: Landorus/);

    // The Z-Move knocked Ogerpon out, so p1 waits while p2 sends in Scizor. Round 2 made its two
    // "no longer offered" checks here, on p1's empty list, where they could not fail. They are made
    // below on real move requests instead.
    expect(legalActions(battle, 'p1', 'omniscient')).toEqual([]);
    step(battle, { p2: { kind: 'switch', slot: 2 } });

    // Landorus-Therian still holds the used Z-Crystal: its moves come without any variant.
    const modifiers = (): unknown[] =>
      legalActions(battle, 'p1', 'omniscient').flatMap((a) => (a.kind === 'move' ? [a.modifier] : []));
    expect(modifiers()).toEqual([undefined, undefined, undefined, undefined]);

    // Charizard, already Mega Evolved, comes back in: no second Mega Evolution, and no Tera either.
    step(battle, { p1: { kind: 'switch', slot: 2 }, p2: { kind: 'move', slot: 4 } });
    expect(logOf(battle).join('\n')).toMatch(/\|switch\|p1a: Charizard\|Charizard-Mega-Y/);
    expect(modifiers()).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('A4: seeded random playouts finish in every format', () => {
  const playouts = tierSize({ smoke: 10, full: 40 });
  const fixed = (a: FixtureTeamId, b: FixtureTeamId) => (): Record<SideId, string> => ({
    p1: fixtureTeam(a),
    p2: fixtureTeam(b),
  });
  const cases: readonly (readonly [FormatId, (game: number) => Record<SideId, string>])[] = [
    [OU, fixed('OU_A', 'OU_B')],
    [ND, fixed('ND_A', 'ND_B')],
    [ND_AG, fixed('ND_A', 'ND_B')],
    [RANDOM, (game) => ({ p1: randomTeam(RANDOM, 2 * game + 1), p2: randomTeam(RANDOM, 2 * game + 2) })],
  ];

  it.each(cases)(`%s: ${playouts} playouts end with zero errors`, { timeout: 300_000 }, (format, teamsFor) => {
    const unfinished: number[] = [];
    const errors: string[] = [];
    let turns = 0;
    for (let game = 0; game < playouts; game++) {
      const result = randomPlayout({ format, teams: teamsFor(game), seedNumber: 1000 + game });
      if (!result.record.ended) unfinished.push(game);
      errors.push(...result.errors.map((error) => `game ${game}: ${error.name}: ${error.message}`));
      turns += result.record.turns;
    }
    expect(errors).toEqual([]);
    expect(unfinished).toEqual([]);
    console.log(`A4 ${format}: ${playouts}/${playouts} finished, average turns ${(turns / playouts).toFixed(1)}`);
  });
});

describe('randomActions', () => {
  /** Hands out the given numbers in order and fails the test if asked for more. */
  function scripted(...numbers: number[]): () => number {
    return () => {
      const next = numbers.shift();
      if (next === undefined) throw new Error('more random numbers were drawn than the test expected');
      return next;
    };
  }

  const blissey = importTeam('Blissey\nAbility: Natural Cure\n- Seismic Toss');
  const weak = importTeam(
    'Magikarp\nAbility: Swift Swim\nLevel: 1\n- Splash\n\nFeebas\nAbility: Swift Swim\nLevel: 1\n- Splash',
  );

  it('draws for p1 first and then for p2, each among its own legal actions', () => {
    const battle = create({ format: ND_AG, seed: toSeed([1, 2, 3, 4]), teams: { p1: weak, p2: blissey } });
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    const p1 = legalActions(battle, 'p1', 'omniscient');
    const p2 = legalActions(battle, 'p2', 'omniscient');
    expect(p1.length).toBeGreaterThan(1);
    // 0.99 picks the last action of the side that draws first, 0 the first action of the other.
    expect(randomActions(battle, scripted(0.99, 0))).toEqual({ p1: p1.at(-1), p2: p2[0] });
  });

  it('draws nothing for a side that is waiting', () => {
    const battle = create({ format: ND_AG, seed: toSeed([1, 2, 3, 4]), teams: { p1: blissey, p2: weak } });
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    step(battle, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } }); // Magikarp faints
    expect(randomActions(battle, scripted(0))).toEqual({ p2: { kind: 'switch', slot: 2 } });
  });

  it('throws when neither side can act', () => {
    const battle = create({ format: ND_AG, seed: toSeed([1, 2, 3, 4]), teams: { p1: blissey, p2: blissey } });
    step(battle, { p1: DEFAULT, p2: DEFAULT });
    for (let turn = 0; turn < 20 && !statusOf(battle).ended; turn++) {
      step(battle, { p1: { kind: 'move', slot: 1 }, p2: { kind: 'move', slot: 1 } });
    }
    expect(statusOf(battle).ended).toBe(true);
    expect(() => randomActions(battle, scripted())).toThrow(/neither side can act/);
  });
});

describe('randomPlayout', () => {
  const options = {
    format: RANDOM,
    teams: { p1: randomTeam(RANDOM, 1), p2: randomTeam(RANDOM, 2) },
    seedNumber: 1000,
  };

  // This record pins the seeds and the order of the random draws (p1 first, nothing for a waiting
  // side). With them, the 40 playouts per format have the average turn counts of round 2's out_a.txt.
  it('is reproducible: the same options always give this record', () => {
    const expected = { ended: true, turns: 83, decisions: 96, winner: 'p2' };
    const first = randomPlayout(options);
    expect(first.errors).toEqual([]);
    expect(first.record).toEqual(expected);
    expect(randomPlayout(options).record).toEqual(expected);
  });

  it('stops at the turn limit and reports the game as not ended', () => {
    const result = randomPlayout({ ...options, maxTurns: 3 });
    expect(result.errors).toEqual([]);
    expect(result.record).toMatchObject({ ended: false, turns: 3, winner: null });
  });

  it('records a failure in errors instead of throwing or hiding it', () => {
    const result = randomPlayout({ ...options, format: toFormatId('gen9doesnotexist') });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.name).toBe('SimulatorError');
    expect(result.record).toEqual({ ended: false, turns: 0, decisions: 0, winner: null });
  });
});
