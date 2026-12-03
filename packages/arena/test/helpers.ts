import { toFormatId } from '@battlelens/core';
import type { FormatId, PlayerAgent, SideId } from '@battlelens/core';
import { generateTeam, importTeam } from '@battlelens/sim-adapter';
import { fixtureTeam, seed4 } from '@battlelens/testkit';
import type { FixtureTeamId } from '@battlelens/testkit';
import type { PlayGameOptions, Provenance, RecordTeam } from '../src/index.js';

export const PROVENANCE: Provenance = {
  commit: '0000000000000000000000000000000000000000',
  dirty: false,
  node: 'v0.0.0',
  os: { platform: 'test', release: '0', arch: 'test' },
  packages: { '@battlelens/arena': '0.0.0' },
};

export const FOUR_FORMATS: readonly FormatId[] = [
  toFormatId('gen9randombattle'),
  toFormatId('gen7randombattle'),
  toFormatId('gen9ou'),
  toFormatId('gen9nationaldexag'),
];

const FIXTURES: Readonly<Record<string, readonly [FixtureTeamId, FixtureTeamId]>> = {
  gen9ou: ['OU_A', 'OU_B'],
  gen9nationaldexag: ['ND_A', 'ND_B'],
};

function fixture(id: FixtureTeamId): RecordTeam {
  return { packed: fixtureTeam(id), source: { kind: 'fixture', id } };
}

/**
 * Game `game` of the format: battle seed seed4(810_000 + game); generated teams from seed4(820_000 + 2*game)
 * and the next, or the format's two fixture teams taking turns as p1 (spec 7, test 5): even game, team A is
 * p1; odd game, team B is p1. Agent seeds: 830_000 + 2*game for p1 and one more for p2.
 */
export function gameOptions(format: FormatId, game: number, agents: Record<SideId, PlayerAgent>): PlayGameOptions {
  const fixtures = FIXTURES[format];
  let teams: Record<SideId, RecordTeam>;
  if (fixtures) {
    const [a, b] = fixtures;
    teams = game % 2 === 0 ? { p1: fixture(a), p2: fixture(b) } : { p1: fixture(b), p2: fixture(a) };
  } else {
    const seeds = { p1: seed4(820_000 + 2 * game), p2: seed4(820_000 + 2 * game + 1) };
    teams = {
      p1: { packed: generateTeam(format, seeds.p1), source: { kind: 'generated', seed: seeds.p1 } },
      p2: { packed: generateTeam(format, seeds.p2), source: { kind: 'generated', seed: seeds.p2 } },
    };
  }
  return {
    format,
    seed: seed4(810_000 + game),
    teams,
    agents,
    agentSeeds: { p1: 830_000 + 2 * game, p2: 830_000 + 2 * game + 1 },
    provenance: PROVENANCE,
  };
}

export function set(headline: string, details: readonly string[], moves: readonly string[]): string {
  return [headline, ...details, ...moves.map((move) => `- ${move}`)].join('\n');
}

export function team(...sets: string[]): string {
  return importTeam(sets.join('\n\n'));
}

export function fixedTeam(packed: string): RecordTeam {
  return { packed, source: { kind: 'fixture', id: 'test' } };
}
