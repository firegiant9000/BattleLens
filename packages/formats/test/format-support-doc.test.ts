import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FORMATS, LEVEL1_CRITERIA, SUPPORT_LEVELS, renderFormatSupport } from '../src/index.js';
import type { FormatEntry, Level1CriterionId } from '../src/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const docPath = path.join(repoRoot, 'docs', 'FORMAT_SUPPORT.md');

describe('docs/FORMAT_SUPPORT.md', () => {
  it('matches the registry; after changing the registry, run `npm run docs:formats`', () => {
    expect(readFileSync(docPath, 'utf8')).toBe(renderFormatSupport(FORMATS));
  });
});

describe('renderFormatSupport', () => {
  const text = renderFormatSupport(FORMATS);

  it('lists the level and the Stage 0 target of every registered format', () => {
    const name = (level: number) => `${level}, ${SUPPORT_LEVELS.find((l) => l.level === level)?.name}`;
    for (const format of FORMATS) {
      expect(text).toContain(
        `| \`${format.id}\` | ${format.teams} | ${name(format.level)} | ${name(format.stage0Target)} |`,
      );
    }
  });

  it.each([
    ['a vertical bar', 'passes on fixtures | pending a second source'],
    ['a line break', 'passes on fixtures\npending a second source'],
    ['a carriage return', 'passes on fixtures\rpending a second source'],
  ])('refuses a note with %s, which would break the table', (_label, note) => {
    const broken: FormatEntry[] = FORMATS.map((f) => (f.id === 'gen9ou' ? { ...f, note } : f));
    expect(() => renderFormatSupport(broken)).toThrow(/gen9ou/);
  });

  it('names the only level 1 target of Stage 0', () => {
    expect(text).toContain('Level 1 targets in Stage 0: `gen9randombattle`.');
  });

  it('states what a constructed-team format needs for level 1', () => {
    expect(text).toContain('at least six distinct teams from at least two independent sources');
  });

  it('follows the registry: a promoted format and its met criteria show up in the text', () => {
    // Both states are built here, so the test does not depend on which of them the registry holds today.
    const criteria = (met: boolean) =>
      Object.fromEntries(LEVEL1_CRITERIA.map((c) => [c.id, met])) as Record<Level1CriterionId, boolean>;
    const withRandomBattle = (level: 0 | 1, met: boolean): FormatEntry[] =>
      FORMATS.map((f) => (f.id === 'gen9randombattle' ? { ...f, level, level1: criteria(met) } : f));
    const before = renderFormatSupport(withRandomBattle(0, false));
    const changed = renderFormatSupport(withRandomBattle(1, true));
    expect(changed).not.toBe(before);
    expect(before).toContain('| `gen9randombattle` | generated | 0, recognized | 1, mechanically validated |');
    expect(before).toContain(`| \`gen9randombattle\` |${' not met |'.repeat(LEVEL1_CRITERIA.length)}`);
    expect(changed).toContain('| `gen9randombattle` | generated | 1, mechanically validated | 1, mechanically validated |');
    expect(changed).toContain(`| \`gen9randombattle\` |${' met |'.repeat(LEVEL1_CRITERIA.length)}`);
  });

  it('shows a format note in the table of current levels', () => {
    const noted: FormatEntry[] = FORMATS.map((f) => (f.id === 'gen9monotype' ? { ...f, note: 'a note for this test' } : f));
    expect(renderFormatSupport(noted)).toContain(
      '| `gen9monotype` | constructed | 0, recognized | 0, recognized | a note for this test |',
    );
    expect(text).toContain(
      '| `gen9ou` | constructed | 0, recognized | 0, recognized | mechanical checks pass on one team source |',
    );
  });

  it('uses LF line endings and ends with one newline', () => {
    expect(text).not.toContain('\r');
    expect(text.endsWith('\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
  });
});
