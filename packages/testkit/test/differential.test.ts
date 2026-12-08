// S0-09: the simulator against @smogon/calc, a port of round 2's Experiment G1. For turn-one single-hit
// damaging moves, a non-critical hit passes if the simulator's damage is in the calculator's roll set or
// is capped by remaining HP; critical hits use the critical roll set; misses are counted, never failed.
// The known list in fixtures/golden/known-mismatches.json is built once from the full tier and edited by
// hand. No test writes it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';
import { importTeam, leadWith, teamSize } from '@battlelens/sim-adapter';
import {
  currentTier,
  differentialProblems,
  fixtureTeam,
  parseKnownMismatches,
  randomTeam,
  runDifferential,
  tierSize,
  totalCounters,
} from '../src/index.js';
import type { DifferentialRecord, FormatCounters, KnownMismatch, Matchup, Mismatch } from '../src/index.js';

const OU = toFormatId('gen9ou');
const ND_AG = toFormatId('gen9nationaldexag');
const RANDOM = toFormatId('gen9randombattle');

const GOLDEN_FILE = 'fixtures/golden/known-mismatches.json';
const known = parseKnownMismatches(JSON.parse(readFileSync(new URL(`../../../${GOLDEN_FILE}`, import.meta.url), 'utf8')));

const randomMatchup = (i: number): Matchup => ({
  format: RANDOM,
  teams: { p1: randomTeam(RANDOM, 50000 + 2 * i), p2: randomTeam(RANDOM, 50001 + 2 * i) },
});

/** Every lead permutation of two fixture teams, each as attacker and as defender. */
function leadMatchups(format: FormatId, a: string, b: string, leads: number): Matchup[] {
  expect(teamSize(a)).toBe(6);
  expect(teamSize(b)).toBe(6);
  const matchups: Matchup[] = [];
  for (let i = 0; i < leads; i++) {
    for (let j = 0; j < leads; j++) {
      const ta = leadWith(a, i);
      const tb = leadWith(b, j);
      matchups.push({ format, teams: { p1: ta, p2: tb } }, { format, teams: { p1: tb, p2: ta } });
    }
  }
  return matchups;
}

/** The smoke sample is a subset of the full one, so a mismatch found in smoke is also found in full. */
function sample(): Matchup[] {
  const randoms = tierSize({ smoke: 40, full: 400 });
  const leads = tierSize({ smoke: 2, full: 6 });
  return [
    ...Array.from({ length: randoms }, (_, i) => randomMatchup(i)),
    ...leadMatchups(OU, fixtureTeam('OU_A'), fixtureTeam('OU_B'), leads),
    ...leadMatchups(ND_AG, fixtureTeam('ND_A'), fixtureTeam('ND_B'), leads),
  ];
}

const EMPTY_COUNTERS: FormatCounters = {
  cases: 0,
  notSelectable: 0,
  unsupported: 0,
  multiHit: 0,
  didNotMove: 0,
  defenderFirst: 0,
  noDamage: 0,
  misses: 0,
  hits: 0,
  hitsInside: 0,
  naiveHitsInside: 0,
  crits: 0,
  critsInside: 0,
  naiveCritsInside: 0,
  statsCompared: 0,
  statsDifferent: 0,
  categoryDifferent: 0,
};

const percent =(inside: number, total: number): string => (total === 0 ? 'n/a' : `${((100 * inside) / total).toFixed(2)}%`);

describe('S0-09: calculator against simulator, turn-one single-hit damage', () => {
  it('every mismatch is on the known list and agreement is high enough for the tier', { timeout: 1_800_000 }, () => {
    const { record, errors } = runDifferential(sample());
    for (const [format, c] of Object.entries(record.formats)) {
      const mismatches = record.mismatches.filter((m) => m.format === format);
      console.log(
        `S0-09 ${format}: ${c.cases} move cases, ${c.notSelectable} not selectable, ${c.multiHit} multi-hit skipped, ` +
          `${c.unsupported} unsupported; ` +
          `non-critical inside ${c.hitsInside}/${c.hits} (${percent(c.hitsInside, c.hits)}), ` +
          `critical inside ${c.critsInside}/${c.crits} (${percent(c.critsInside, c.crits)}), ` +
          `naive inside ${c.naiveHitsInside}/${c.hits} and ${c.naiveCritsInside}/${c.crits}, ` +
          `${c.misses} misses; ${mismatches.length} mismatching matchups`,
      );
    }
    console.log(`S0-09 unsupported species: ${record.unsupportedSpecies.join(', ') || 'none'}`);
    console.log(`S0-09 ${currentTier()} tier: ${record.mismatches.length} distinct mismatching matchups`);

    expect(errors).toEqual([]);
    expect(differentialProblems(record, known, currentTier())).toEqual([]);
  });

  // Pins the seeds and the order of the random draws, with a sample that does not depend on the tier.
  // Matchup 0 alone has no hit (the defender moves first in all 24 copies), so the first five are pinned too.
  it('is reproducible: Random Battle matchups give these counts', { timeout: 120_000 }, () => {
    const counts = (matchups: number): unknown => {
      const { record, errors } = runDifferential(Array.from({ length: matchups }, (_, i) => randomMatchup(i)));
      return { counters: record.formats[RANDOM], mismatches: record.mismatches.length, errors };
    };
    const zero = { ...EMPTY_COUNTERS, cases: 2, defenderFirst: 24, statsCompared: 2 };
    const five = {
      ...EMPTY_COUNTERS,
      cases: 14,
      didNotMove: 12,
      defenderFirst: 81,
      misses: 4,
      hits: 69,
      hitsInside: 69,
      naiveHitsInside: 69,
      crits: 2,
      critsInside: 2,
      naiveCritsInside: 2,
      statsCompared: 14,
    };
    for (let run = 0; run < 2; run++) {
      expect(counts(1)).toEqual({ counters: zero, mismatches: 0, errors: [] });
      expect(counts(5)).toEqual({ counters: five, mismatches: 0, errors: [] });
    }
  });

  describe('the check can fail (hand-built records, no simulator)', () => {
    const counters = (changes: Partial<FormatCounters> = {}): FormatCounters => ({
      cases: 0,
      notSelectable: 0,
      unsupported: 0,
      multiHit: 0,
      didNotMove: 0,
      defenderFirst: 0,
      noDamage: 0,
      misses: 0,
      hits: 1000,
      hitsInside: 1000,
      naiveHitsInside: 800,
      crits: 1000,
      critsInside: 1000,
      naiveCritsInside: 800,
      statsCompared: 0,
      statsDifferent: 0,
      categoryDifferent: 0,
      ...changes,
    });
    const mismatch = (matchup = 'A -> B', kind: 'hit' | 'crit' = 'hit', format: FormatId = OU): Mismatch => ({
      format,
      kind,
      matchup,
      observed: [1],
      calculator: '2-3',
      count: 1,
      events: [],
      attackerLevel: 100,
      defenderLevel: 100,
      weather: null,
      terrain: null,
    });
    const record = (formats: Record<string, FormatCounters>, mismatches: Mismatch[] = []): DifferentialRecord => ({
      formats,
      mismatches,
      unsupportedSpecies: [],
    });
    const listed = (matchup = 'A -> B', kind: 'hit' | 'crit' = 'hit', format = 'gen9ou'): KnownMismatch => ({
      format,
      kind,
      matchup,
      reason: 'test',
    });

    it('passes a clean record in both tiers', () => {
      const clean = record({ gen9ou: counters() });
      expect(differentialProblems(clean, [], 'smoke')).toEqual([]);
      expect(differentialProblems(clean, [], 'full')).toEqual([]);
    });

    it('fails a mismatch that is not on the list, in both tiers', () => {
      const r = record({ gen9ou: counters() }, [mismatch()]);
      for (const tier of ['smoke', 'full'] as const) {
        expect(differentialProblems(r, [], tier)).toEqual([expect.stringMatching(/^not on the known list: \[gen9ou\/hit\] A -> B/)]);
        // The kind is part of the identity: a listed crit does not cover a hit.
        expect(differentialProblems(r, [listed('A -> B', 'crit')], tier)).toContainEqual(expect.stringMatching(/^not on the known list/));
        expect(differentialProblems(r, [listed()], tier)).toEqual([]);
      }
    });

    it('fails a listed mismatch that was not found in the full tier only', () => {
      const r = record({ gen9ou: counters() });
      expect(differentialProblems(r, [listed()], 'smoke')).toEqual([]);
      expect(differentialProblems(r, [listed()], 'full')).toEqual([expect.stringMatching(/known list but not found: \[gen9ou\/hit\] A -> B/)]);
    });

    it('fails agreement below 95% in the smoke tier', () => {
      expect(differentialProblems(record({ gen9ou: counters({ hitsInside: 900, crits: 0, critsInside: 0, naiveCritsInside: 0 }) }), [], 'smoke')).toHaveLength(1);
      expect(differentialProblems(record({ gen9ou: counters({ hitsInside: 950, crits: 0, critsInside: 0, naiveCritsInside: 0 }) }), [], 'smoke')).toEqual([]);
    });

    it('fails non-critical and critical agreement below 99.0% in one format in the full tier', () => {
      const other = counters();
      expect(differentialProblems(record({ gen9ou: counters({ hitsInside: 989 }), gen9randombattle: other }), [], 'full')).toEqual([
        expect.stringMatching(/^gen9ou: non-critical agreement 989 of 1000/),
      ]);
      expect(differentialProblems(record({ gen9ou: other, gen9randombattle: counters({ critsInside: 989 }) }), [], 'full')).toEqual([
        expect.stringMatching(/^gen9randombattle: critical agreement 989 of 1000/),
      ]);
    });

    it('passes exactly 99.0%', () => {
      const exact = counters({ hitsInside: 990, critsInside: 990, naiveHitsInside: 100, naiveCritsInside: 100 });
      expect(differentialProblems(record({ gen9ou: exact }), [], 'full')).toEqual([]);
    });

    it('fails zero critical hits in a format in the full tier, and no hit at all in both', () => {
      const noCrits = counters({ crits: 0, critsInside: 0, naiveCritsInside: 0 });
      expect(differentialProblems(record({ gen9ou: noCrits }), [], 'full')).toEqual([expect.stringMatching(/critical agreement 0 of 0/)]);
      expect(differentialProblems(record({ gen9ou: noCrits }), [], 'smoke')).toEqual([]);
      const none = counters({ hits: 0, hitsInside: 0, naiveHitsInside: 0, crits: 0, critsInside: 0, naiveCritsInside: 0 });
      for (const tier of ['smoke', 'full'] as const) {
        expect(differentialProblems(record({ gen9ou: none }), [], tier)).toContainEqual('no non-critical hit was observed');
      }
    });

    it('fails when naive mode does not score strictly lower than corrected mode', () => {
      const same = counters({ naiveHitsInside: 1000, naiveCritsInside: 1000 });
      for (const tier of ['smoke', 'full'] as const) {
        expect(differentialProblems(record({ gen9ou: same }), [], tier)).toEqual([expect.stringMatching(/does not score strictly lower/)]);
      }
    });

    it('fails a stats description or a move category that differs, in both tiers, and passes a clean record that compared stats', () => {
      for (const tier of ['smoke', 'full'] as const) {
        expect(differentialProblems(record({ gen9ou: counters({ statsCompared: 500 }) }), [], tier)).toEqual([]);
        expect(differentialProblems(record({ gen9ou: counters({ statsCompared: 500, statsDifferent: 1 }) }), [], tier)).toEqual([
          expect.stringMatching(/^gen9ou: 1 of 500 .*stats/),
        ]);
        expect(differentialProblems(record({ gen9ou: counters({ categoryDifferent: 1 }) }), [], tier)).toEqual([
          expect.stringMatching(/^gen9ou: 1 .*categor/),
        ]);
      }
    });

    it('sums the counters of every format', () => {
      const total = totalCounters(record({ a: counters({ hits: 3 }), b: counters({ hits: 4 }) }));
      expect(total.hits).toBe(7);
    });
  });

  describe('the known list', () => {
    it('is well formed', () => {
      expect(known.length).toBeGreaterThanOrEqual(0);
      expect(() => parseKnownMismatches({ mismatches: [{ format: 'f', kind: 'miss', matchup: 'm', reason: 'r' }] })).toThrow(/kind/);
      expect(() => parseKnownMismatches({ mismatches: [{ format: 'f', kind: 'hit', matchup: '', reason: 'r' }] })).toThrow(/matchup/);
      const entry = { format: 'f', kind: 'hit', matchup: 'm', reason: 'r' };
      expect(() => parseKnownMismatches({ mismatches: [entry, entry] })).toThrow(/duplicate/);
    });
  });

  describe('scripted battles with a certain outcome', () => {
    const set = (headline: string, details: string[], moves: string[]): string =>
      [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
    const team = (...sets: string[]): string => importTeam(sets.join('\n\n'));
    const BLISSEY = set('Blissey', ['Ability: Natural Cure'], ['Seismic Toss', 'Soft-Boiled']);

    it('fixed damage equal to the level is inside the roll set on every seeded copy', () => {
      // Shuckle is slower than Blissey and survives, so every copy ends as a plain hit of 100.
      const shuckle = set('Shuckle', ['Ability: Sturdy'], ['Splash']);
      const { record, errors } = runDifferential([{ format: ND_AG, teams: { p1: team(BLISSEY), p2: team(shuckle) } }]);
      expect(errors).toEqual([]);
      expect(record.mismatches).toEqual([]);
      expect(record.formats[ND_AG]).toMatchObject({ cases: 1, hits: 12, hitsInside: 12, crits: 0, misses: 0, unsupported: 0 });
    });

    it('damage capped by the remaining HP of a knocked-out target counts as inside', () => {
      // A level 1 Magikarp has far fewer than 100 HP, so the log shows less damage than the 100 the calculator rolls.
      const magikarp = set('Magikarp', ['Ability: Swift Swim', 'Level: 1'], ['Splash']);
      const { record, errors } = runDifferential([{ format: ND_AG, teams: { p1: team(BLISSEY), p2: team(magikarp) } }]);
      expect(errors).toEqual([]);
      expect(record.mismatches).toEqual([]);
      expect(record.formats[ND_AG]).toMatchObject({ cases: 1, hits: 12, hitsInside: 12, crits: 0, misses: 0 });
    });

    it('damage that a Focus Sash or Sturdy stops at 1 HP counts as capped, and the same damage without one does not', () => {
      // A level 100 Blissey's Seismic Toss does 100. A level 30 Shuckle has fewer HP than that.
      const sturdy = set('Shuckle', ['Ability: Sturdy', 'Level: 30'], ['Splash']);
      const sash = set('Shuckle @ Focus Sash', ['Ability: Gluttony', 'Level: 30'], ['Splash']);
      for (const shuckle of [sturdy, sash]) {
        const { record, errors } = runDifferential([{ format: ND_AG, teams: { p1: team(BLISSEY), p2: team(shuckle) } }]);
        expect(errors).toEqual([]);
        expect(record.mismatches).toEqual([]);
        expect(record.formats[ND_AG]).toMatchObject({ cases: 1, hits: 12, hitsInside: 12, crits: 0, misses: 0 });
      }
      // Without either, a hit that leaves the target alive must be in the roll set: False Swipe leaves 1 HP too,
      // and the calculator's rolls for it are far higher.
      const swiper = set('Garchomp', ['Ability: Rough Skin'], ['False Swipe']);
      const frail = set('Shuckle', ['Ability: Gluttony', 'Level: 1'], ['Splash']);
      const { record, errors } = runDifferential([{ format: ND_AG, teams: { p1: team(swiper), p2: team(frail) } }]);
      expect(errors).toEqual([]);
      const counted = record.formats[ND_AG];
      expect((counted?.hits ?? 0) + (counted?.crits ?? 0)).toBe(12);
      expect((counted?.hitsInside ?? 0) + (counted?.critsInside ?? 0)).toBe(0);
      expect(record.mismatches.length).toBeGreaterThan(0);
    });

    it('a Pokémon transformed by Imposter hits with the copied stats: corrected mode agrees, naive mode does not', () => {
      // A level 50 Ditto becomes the level 100 Snorlax in front of it, and its Choice Scarf lets it move first.
      // The full tier found this in Random Battle, as a Seviper and an Oinkologne that were Ditto.
      const ditto = set('Ditto @ Choice Scarf', ['Ability: Imposter', 'Level: 50'], ['Transform']);
      const snorlax = set('Snorlax', ['Ability: Thick Fat'], ['Body Slam', 'Rest']);
      const { record, errors } = runDifferential([{ format: ND_AG, teams: { p1: team(ditto), p2: team(snorlax) } }]);
      expect(errors).toEqual([]);
      expect(record.mismatches).toEqual([]);
      const counted = record.formats[ND_AG];
      expect(counted).toMatchObject({ cases: 1, misses: 0, defenderFirst: 0, didNotMove: 0, unsupported: 0 });
      expect((counted?.hits ?? 0) + (counted?.crits ?? 0)).toBe(12);
      expect(counted?.hitsInside).toBe(counted?.hits);
      expect(counted?.critsInside).toBe(counted?.crits);
      expect((counted?.naiveHitsInside ?? 0) + (counted?.naiveCritsInside ?? 0)).toBe(0);
    });
  });

  describe('matchups the calculator cannot build are counted, never passed', () => {
    it('counts the damaging moves as unsupported and records the species', () => {
      const set = (headline: string, ability: string, moves: string[]): string =>
        [headline, `Ability: ${ability}`, ...moves.map((move) => `- ${move}`)].join('\n');
      const furfrou = importTeam(set('Furfrou-Dandy', 'Fur Coat', ['Tackle', 'Quick Attack', 'Swords Dance']));
      const shellos = importTeam(set('Shellos-East', 'Sticky Hold', ['Tackle', 'Mud-Slap', 'Recover']));
      const { record, errors } = runDifferential([
        { format: ND_AG, teams: { p1: furfrou, p2: shellos } },
        { format: ND_AG, teams: { p1: shellos, p2: furfrou } },
      ]);
      expect(errors).toEqual([]);
      expect(record.formats[ND_AG]).toMatchObject({ cases: 4, unsupported: 4, hits: 0, crits: 0, hitsInside: 0, critsInside: 0 });
      expect(record.unsupportedSpecies).toEqual(['Furfrou-Dandy', 'Shellos-East']);
      expect(record.mismatches).toEqual([]);
    });
  });
});
