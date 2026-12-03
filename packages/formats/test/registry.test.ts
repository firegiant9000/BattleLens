import { describe, expect, it } from 'vitest';
import { toFormatId } from '@battlelens/core';
import { FORMATS, LEVEL1_CRITERIA, SUPPORT_LEVELS, getFormat, registryProblems } from '../src/index.js';
import type { FormatEntry, Level1CriterionId } from '../src/index.js';

function allCriteria(met: boolean): Record<Level1CriterionId, boolean> {
  return Object.fromEntries(LEVEL1_CRITERIA.map((c) => [c.id, met])) as Record<Level1CriterionId, boolean>;
}

function entry(overrides: Partial<FormatEntry>): FormatEntry {
  return {
    id: toFormatId('gen9example'),
    teams: 'constructed',
    level: 0,
    stage0Target: 0,
    level1: allCriteria(false),
    ...overrides,
  };
}

describe('support levels', () => {
  it('are the five levels 0 to 4, in order', () => {
    expect(SUPPORT_LEVELS.map((l) => [l.level, l.name])).toEqual([
      [0, 'recognized'],
      [1, 'mechanically validated'],
      [2, 'analytically supported'],
      [3, 'strategically supported'],
      [4, 'competitively benchmarked'],
    ]);
  });
});

describe('level 1 criteria', () => {
  it('are the five full-tier checks, calculator coverage and team coverage', () => {
    expect(LEVEL1_CRITERIA.map((c) => c.id)).toEqual([
      'team-legality',
      'legal-actions',
      'clone-fidelity',
      'differential',
      'tracker',
      'calculator-coverage',
      'team-coverage',
    ]);
  });
});

describe('the registry', () => {
  it('registers the Stage 0 formats and gen7randombattle', () => {
    expect(FORMATS.map((f) => f.id)).toEqual([
      'gen9randombattle',
      'gen7randombattle',
      'gen9ou',
      'gen9nationaldexag',
      'gen9nationaldex',
      'gen9nationaldexmonotype',
      'gen9monotype',
      'custom',
    ]);
  });

  it('has gen9randombattle as the only level 1 target in Stage 0', () => {
    expect(FORMATS.filter((f) => f.stage0Target !== 0).map((f) => [f.id, f.stage0Target])).toEqual([
      ['gen9randombattle', 1],
    ]);
  });

  it('records gen9randombattle as a generated-team format', () => {
    expect(getFormat('gen9randombattle').teams).toBe('generated');
  });

  it('gen7randombattle is a generated-team format at level 0', () => {
    const entry = getFormat('gen7randombattle');
    expect(entry).toMatchObject({ teams: 'generated', level: 0, stage0Target: 0 });
    expect(entry.note).toBe('added in Stage 1 for the arena; not checked against the calculator or the tracker');
  });

  it('gen7randombattle meets the legal-actions and clone-fidelity criteria only', () => {
    expect(getFormat('gen7randombattle').level1).toEqual({
      'team-legality': false,
      'legal-actions': true,
      'clone-fidelity': true,
      differential: false,
      tracker: false,
      'calculator-coverage': false,
      'team-coverage': false,
    });
  });

  it('records every level 1 criterion as met or unmet in every entry', () => {
    const ids = LEVEL1_CRITERIA.map((c) => c.id).sort();
    for (const format of FORMATS) {
      expect(Object.keys(format.level1).sort(), format.id).toEqual(ids);
      for (const id of ids) expect(typeof format.level1[id], `${format.id} ${id}`).toBe('boolean');
    }
  });

  it('has no format at level 1 or above with an unmet criterion, and no other problem', () => {
    expect(registryProblems(FORMATS)).toEqual([]);
  });

  it('holds gen9randombattle at level 1 and every other format at level 0', () => {
    expect(FORMATS.filter((f) => f.level !== 0).map((f) => [f.id, f.level])).toEqual([['gen9randombattle', 1]]);
  });

  // Decisions 0004 (item 3) and 0015: the five mechanical checks pass on the fixture teams, which are one
  // source, so the two formats carry the note, lack calculator coverage and team coverage, and stay at level 0.
  it('gives gen9ou and gen9nationaldexag the note "mechanical checks pass on one team source"', () => {
    for (const id of ['gen9ou', 'gen9nationaldexag']) {
      const format = getFormat(id);
      expect(format.note, id).toBe('mechanical checks pass on one team source');
      expect(format.level, id).toBe(0);
      expect(
        LEVEL1_CRITERIA.filter((c) => !format.level1[c.id]).map((c) => c.id),
        id,
      ).toEqual(['calculator-coverage', 'team-coverage']);
    }
    expect(FORMATS.filter((f) => f.note === 'mechanical checks pass on one team source').map((f) => f.id)).toEqual([
      'gen9ou',
      'gen9nationaldexag',
    ]);
  });

  it('refuses to look up a format that is not registered', () => {
    expect(() => getFormat('gen8ou')).toThrow(/gen8ou/);
  });
});

describe('registryProblems', () => {
  it('accepts level 1 when every criterion is met and level 1 is the target', () => {
    expect(registryProblems([entry({ level: 1, stage0Target: 1, level1: allCriteria(true) })])).toEqual([]);
  });

  it('reports a format at level 1 with an unmet criterion, naming both', () => {
    const level1 = { ...allCriteria(true), 'team-coverage': false };
    expect(registryProblems([entry({ level: 1, stage0Target: 1, level1 })])).toEqual([
      'gen9example is at level 1 but level 1 criterion team-coverage is not met',
    ]);
  });

  it('reports every unmet criterion, not only the first', () => {
    const problems = registryProblems([entry({ level: 1, stage0Target: 1 })]);
    expect(problems).toHaveLength(LEVEL1_CRITERIA.length);
  });

  it('reports a level above 1, because no criteria are defined for levels 2 to 4', () => {
    const problems = registryProblems([entry({ level: 2, stage0Target: 2, level1: allCriteria(true) })]);
    expect(problems).toEqual(['gen9example is at level 2 but no criteria are defined for levels above 1']);
  });

  it('reports a format promoted above its Stage 0 target', () => {
    const problems = registryProblems([entry({ level: 1, stage0Target: 0, level1: allCriteria(true) })]);
    expect(problems).toEqual(['gen9example is at level 1, above its Stage 0 target of 0']);
  });

  it('reports a format id that is registered twice', () => {
    expect(registryProblems([entry({}), entry({})])).toEqual(['gen9example is registered more than once']);
  });
});
