import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTeam } from '@battlelens/sim-adapter';

const TEAMS_DIR = fileURLToPath(new URL('../../../fixtures/teams/', import.meta.url));

export const FIXTURE_TEAM_IDS = ['OU_A', 'OU_B', 'ND_A', 'ND_B'] as const;

export type FixtureTeamId = (typeof FIXTURE_TEAM_IDS)[number];

export interface FixtureTeam {
  readonly id: FixtureTeamId;
  /** Teams with the same source id count as one team source for format support levels. */
  readonly sourceId: string;
  readonly sourceDescription: string;
  readonly packed: string;
}

interface TeamIndex {
  readonly sources: readonly { readonly id: string; readonly description: string }[];
  readonly teams: readonly { readonly id: string; readonly file: string; readonly source: string }[];
}

let cache: readonly FixtureTeam[] | undefined;

/** Reads `fixtures/teams/teams.json` and the team files it lists, in the order of FIXTURE_TEAM_IDS. */
export function loadFixtureTeams(): readonly FixtureTeam[] {
  if (cache) return cache;
  const index = JSON.parse(readFileSync(path.join(TEAMS_DIR, 'teams.json'), 'utf8')) as TeamIndex;
  const listed = index.teams.map((team) => team.id);
  if (listed.length !== FIXTURE_TEAM_IDS.length || FIXTURE_TEAM_IDS.some((id) => !listed.includes(id))) {
    throw new Error(`fixtures/teams/teams.json lists ${listed.join(', ')}; expected ${FIXTURE_TEAM_IDS.join(', ')}`);
  }
  cache = FIXTURE_TEAM_IDS.map((id) => {
    const entry = index.teams.find((team) => team.id === id);
    const source = index.sources.find((candidate) => candidate.id === entry?.source);
    if (!entry || !source) throw new Error(`fixtures/teams/teams.json: team ${id} has no known source`);
    const text = readFileSync(path.join(TEAMS_DIR, entry.file), 'utf8');
    return { id, sourceId: source.id, sourceDescription: source.description, packed: importTeam(text) };
  });
  return cache;
}

/** One fixture team, packed. */
export function fixtureTeam(id: FixtureTeamId): string {
  const team = loadFixtureTeams().find((candidate) => candidate.id === id);
  if (!team) throw new Error(`no fixture team ${JSON.stringify(id)}`);
  return team.packed;
}
