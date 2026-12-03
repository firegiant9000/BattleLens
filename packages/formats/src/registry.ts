import { toFormatId } from '@battlelens/core';
import type { FormatId } from '@battlelens/core';

export type SupportLevel = 0 | 1 | 2 | 3 | 4;

export interface SupportLevelInfo {
  readonly level: SupportLevel;
  readonly name: string;
  readonly meaning: string;
}

export const SUPPORT_LEVELS: readonly SupportLevelInfo[] = [
  { level: 0, name: 'recognized', meaning: 'The format is registered. Nothing is claimed about it.' },
  {
    level: 1,
    name: 'mechanically validated',
    meaning: 'Every level 1 criterion below is met.',
  },
  { level: 2, name: 'analytically supported', meaning: 'Criteria not defined yet.' },
  { level: 3, name: 'strategically supported', meaning: 'Criteria not defined yet.' },
  { level: 4, name: 'competitively benchmarked', meaning: 'Criteria not defined yet.' },
];

export type Level1CriterionId =
  | 'team-legality'
  | 'legal-actions'
  | 'clone-fidelity'
  | 'differential'
  | 'tracker'
  | 'calculator-coverage'
  | 'team-coverage';

export interface Level1Criterion {
  readonly id: Level1CriterionId;
  readonly description: string;
}

export const LEVEL1_CRITERIA: readonly Level1Criterion[] = [
  { id: 'team-legality', description: 'The team legality test passes in the format at full-tier sizes.' },
  { id: 'legal-actions', description: 'The legal-action test passes in the format at full-tier sizes.' },
  { id: 'clone-fidelity', description: 'The clone fidelity test passes in the format at full-tier sizes.' },
  {
    id: 'differential',
    description: 'The simulator-against-calculator differential test passes in the format at full-tier sizes.',
  },
  { id: 'tracker', description: 'The tracker acceptance test passes in the format at full-tier sizes.' },
  { id: 'calculator-coverage', description: 'The calculator coverage test passes for the format.' },
  {
    id: 'team-coverage',
    description:
      'A constructed-team format is tested with at least six distinct teams from at least two independent sources. ' +
      "A generated-team format is tested with the format's own generator across the seeded sample.",
  },
];

/** Where a format's teams come from. `unspecified` is for the `custom` placeholder. */
export type TeamSourceKind = 'generated' | 'constructed' | 'unspecified';

export interface FormatEntry {
  readonly id: FormatId;
  readonly teams: TeamSourceKind;
  /** The level the format holds now. */
  readonly level: SupportLevel;
  /** The highest level Stage 0 is allowed to give the format. */
  readonly stage0Target: SupportLevel;
  readonly note?: string;
  /** For each level 1 criterion, whether it is met. */
  readonly level1: Readonly<Record<Level1CriterionId, boolean>>;
}

// A criterion is switched to `true` only after its test has passed at full-tier sizes in CI on Windows
// and on Linux. A level is raised only when registryProblems() still returns nothing afterwards.
const NOTHING_MET: Readonly<Record<Level1CriterionId, boolean>> = {
  'team-legality': false,
  'legal-actions': false,
  'clone-fidelity': false,
  differential: false,
  tracker: false,
  'calculator-coverage': false,
  'team-coverage': false,
};

// Team legality (S0-06), legal actions (S0-08) and clone fidelity (S0-07) passed for Gen 9 Random Battle
// at full-tier sizes on windows-latest and ubuntu-latest: the Nightly workflow run on commit 1ed5ddf.
// The differential test and calculator coverage (S0-09) passed there the same way: the Nightly workflow
// run on commit 1fd4b59. The tracker acceptance test (S0-10) passed there the same way: the Nightly
// workflow run on commit 6ce0b6b.
// Team coverage: every Random Battle team in those five tests comes from the format's own seeded
// generator, and the full tier passed on both systems in the Nightly workflow run on commit e649525.
// The project owner ruled on 2026-12-02 that this is the evidence for the criterion (decision 0015).
const RANDOM_BATTLE_MET: Readonly<Record<Level1CriterionId, boolean>> = {
  'team-legality': true,
  'legal-actions': true,
  'clone-fidelity': true,
  differential: true,
  tracker: true,
  'calculator-coverage': true,
  'team-coverage': true,
};

// Gen 9 OU and National Dex AG: the five mechanical tests passed on the fixture teams at full-tier sizes
// on windows-latest and ubuntu-latest in the same Nightly runs. Calculator coverage is not run for
// these formats, and the four fixture teams are one source, so both stay at level 0 (decision 0015).
const ONE_TEAM_SOURCE_NOTE = 'mechanical checks pass on one team source';
const MECHANICAL_MET: Readonly<Record<Level1CriterionId, boolean>> = {
  ...NOTHING_MET,
  'team-legality': true,
  'legal-actions': true,
  'clone-fidelity': true,
  differential: true,
  tracker: true,
};

// Gen 7 Random Battle (Stage 1, decision 0018): legal actions (S1-04) and clone fidelity (S1-05) passed
// at full-tier sizes on windows-latest and ubuntu-latest: the Nightly workflow run 47207050177 on commit
// 05d5503. The other criteria are not run for this format, so it stays at level 0.
const GEN7_MET: Readonly<Record<Level1CriterionId, boolean>> = {
  ...NOTHING_MET,
  'legal-actions': true,
  'clone-fidelity': true,
};

export const FORMATS: readonly FormatEntry[] = [
  { id: toFormatId('gen9randombattle'), teams: 'generated', level: 1, stage0Target: 1, level1: RANDOM_BATTLE_MET },
  {
    id: toFormatId('gen7randombattle'),
    teams: 'generated',
    level: 0,
    stage0Target: 0,
    note: 'added in Stage 1 for the arena; not checked against the calculator or the tracker',
    level1: GEN7_MET,
  },
  {
    id: toFormatId('gen9ou'),
    teams: 'constructed',
    level: 0,
    stage0Target: 0,
    note: ONE_TEAM_SOURCE_NOTE,
    level1: MECHANICAL_MET,
  },
  {
    id: toFormatId('gen9nationaldexag'),
    teams: 'constructed',
    level: 0,
    stage0Target: 0,
    note: ONE_TEAM_SOURCE_NOTE,
    level1: MECHANICAL_MET,
  },
  { id: toFormatId('gen9nationaldex'), teams: 'constructed', level: 0, stage0Target: 0, level1: NOTHING_MET },
  { id: toFormatId('gen9nationaldexmonotype'), teams: 'constructed', level: 0, stage0Target: 0, level1: NOTHING_MET },
  { id: toFormatId('gen9monotype'), teams: 'constructed', level: 0, stage0Target: 0, level1: NOTHING_MET },
  {
    id: toFormatId('custom'),
    teams: 'unspecified',
    level: 0,
    stage0Target: 0,
    note: 'placeholder for user-defined rule sets; no check is defined for it',
    level1: NOTHING_MET,
  },
];

/** Looks a format up by id. An id that is not registered is an error, never a default entry. */
export function getFormat(id: string): FormatEntry {
  const found = FORMATS.find((f) => f.id === id);
  if (!found) {
    throw new Error(`format ${JSON.stringify(id)} is not registered; registered: ${FORMATS.map((f) => f.id).join(', ')}`);
  }
  return found;
}

/**
 * Lists everything wrong with a registry: a level the criteria do not support, a level above the
 * Stage 0 target, or an id registered twice. An empty list means the registry is consistent.
 */
export function registryProblems(entries: readonly FormatEntry[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const reportedTwice = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id) && !reportedTwice.has(entry.id)) {
      problems.push(`${entry.id} is registered more than once`);
      reportedTwice.add(entry.id);
    }
    seen.add(entry.id);

    if (entry.level > entry.stage0Target) {
      problems.push(`${entry.id} is at level ${entry.level}, above its Stage 0 target of ${entry.stage0Target}`);
    }
    if (entry.level > 1) {
      problems.push(`${entry.id} is at level ${entry.level} but no criteria are defined for levels above 1`);
    }
    if (entry.level >= 1) {
      for (const criterion of LEVEL1_CRITERIA) {
        if (!entry.level1[criterion.id]) {
          problems.push(`${entry.id} is at level ${entry.level} but level 1 criterion ${criterion.id} is not met`);
        }
      }
    }
  }
  return problems;
}
