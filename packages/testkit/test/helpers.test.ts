import { afterEach, describe, expect, it, vi } from 'vitest';
import { toFormatId } from '@battlelens/core';
import { teamSize, validateTeam } from '@battlelens/sim-adapter';
import {
  FIXTURE_TEAM_IDS,
  currentTier,
  fixtureTeam,
  loadFixtureTeams,
  mulberry32,
  randomTeam,
  seed4,
  tierSize,
} from '../src/index.js';

// The expected values in this file were printed once from the preserved round-2 helpers
// (lib/common.js), so the ports are known to give the same numbers.

describe('seed4', () => {
  it.each([
    [0, [0, 0, 0, 0]],
    [1, [1, 0, 7919, 39193]],
    [1000, [1000, 0, 54680, 2472]],
    [65537, [1, 1, 7919, 39193]],
    [2654435761, [31153, 40503, 23103, 43849]],
  ])('turns %d into the round-2 seed', (n, expected) => {
    expect(seed4(n)).toEqual(expected);
  });

  it.each([-1, 1.5, Number.NaN, 2 ** 32])('rejects %d, which is not an unsigned 32-bit integer', (n) => {
    expect(() => seed4(n)).toThrow(RangeError);
  });
});

describe('mulberry32', () => {
  it('gives the round-2 sequence for a seed', () => {
    const next = mulberry32(1);
    expect([next(), next(), next()]).toEqual([0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
    const other = mulberry32(31007);
    expect([other(), other(), other()]).toEqual([0.2341093234717846, 0.6143942750059068, 0.5512150600552559]);
  });
});

describe('randomTeam', () => {
  it('generates the same Random Battle team as the round-2 helper did for the same number', () => {
    expect(randomTeam(toFormatId('gen9randombattle'), 3)).toBe(
      'Talonflame||HeavyDutyBoots|FlameBody|overheat,roost,bravebird,defog||85,85,85,85,85,85|M|||83|,,,,,Dragon]' +
        'Slaking||ChoiceScarf|Truant|doubleedge,knockoff,gigaimpact,earthquake||85,85,85,85,85,85|F|||84|,,,,,Normal]' +
        'Suicune||Leftovers|Pressure|substitute,scald,icebeam,calmmind||85,,85,85,85,85|N|,0,,,,||82|,,,,,Steel]' +
        'Hariyama||FlameOrb|Guts|headlongrush,facade,closecombat,knockoff||85,85,85,85,85,85|F|||87|,,,,,Normal]' +
        'Glalie||HeavyDutyBoots|InnerFocus|earthquake,freezedry,spikes,taunt||85,85,85,85,85,85|M|||96|,,,,,Water]' +
        'Honchkrow||HeavyDutyBoots|Moxie|bravebird,suckerpunch,uturn,heatwave||85,85,85,85,85,85|F|||86|,,,,,Flying',
    );
  });
});

describe('fixture teams', () => {
  it('holds the four handwritten teams, which are one team source', () => {
    const teams = loadFixtureTeams();
    expect(teams.map((t) => t.id)).toEqual(['OU_A', 'OU_B', 'ND_A', 'ND_B']);
    expect(FIXTURE_TEAM_IDS).toEqual(['OU_A', 'OU_B', 'ND_A', 'ND_B']);
    expect(new Set(teams.map((t) => t.sourceId)).size).toBe(1);
    expect(teams.every((t) => t.sourceDescription === 'handwritten test fixture')).toBe(true);
  });

  it('gives each team as a packed team of six that National Dex AG accepts', () => {
    for (const id of FIXTURE_TEAM_IDS) {
      const packed = fixtureTeam(id);
      expect(teamSize(packed)).toBe(6);
      expect(validateTeam(toFormatId('gen9nationaldexag'), packed)).toEqual([]);
    }
  });

  it('starts each team with the Pokémon round 2 led with', () => {
    expect(fixtureTeam('OU_A').startsWith('Great Tusk|')).toBe(true);
    expect(fixtureTeam('OU_B').startsWith('Landorus-Therian|')).toBe(true);
    expect(fixtureTeam('ND_A').startsWith('Charizard|')).toBe(true);
    expect(fixtureTeam('ND_B').startsWith('Ogerpon-Hearthflame|')).toBe(true);
  });
});

describe('test tiers', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is the smoke tier unless BATTLELENS_TIER says full', () => {
    vi.stubEnv('BATTLELENS_TIER', undefined);
    expect(currentTier()).toBe('smoke');
    expect(tierSize({ smoke: 10, full: 40 })).toBe(10);
    vi.stubEnv('BATTLELENS_TIER', 'smoke');
    expect(tierSize({ smoke: 10, full: 40 })).toBe(10);
  });

  it('uses the full-tier size when BATTLELENS_TIER is full', () => {
    vi.stubEnv('BATTLELENS_TIER', 'full');
    expect(currentTier()).toBe('full');
    expect(tierSize({ smoke: 10, full: 40 })).toBe(40);
  });

  it('rejects any other value instead of falling back to a tier', () => {
    vi.stubEnv('BATTLELENS_TIER', 'slow');
    expect(() => currentTier()).toThrow(/BATTLELENS_TIER/);
  });
});
