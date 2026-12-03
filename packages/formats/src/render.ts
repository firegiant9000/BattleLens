import { LEVEL1_CRITERIA, SUPPORT_LEVELS } from './registry.js';
import type { FormatEntry, SupportLevel } from './registry.js';

function levelLabel(level: SupportLevel): string {
  const info = SUPPORT_LEVELS.find((l) => l.level === level);
  if (!info) throw new Error(`no support level ${level}`);
  return `${info.level}, ${info.name}`;
}

/** Text for one table cell. A vertical bar or a line break would break the table, so it is an error. */
function cell(text: string, where: string): string {
  if (/[|\r\n]/.test(text)) {
    throw new Error(`${where} contains a vertical bar or a line break and cannot go in a table: ${JSON.stringify(text)}`);
  }
  return text;
}

/** The whole text of `docs/FORMAT_SUPPORT.md`, generated from the registry. LF line endings. */
export function renderFormatSupport(entries: readonly FormatEntry[]): string {
  const level1Targets = entries.filter((f) => f.stage0Target >= 1).map((f) => `\`${f.id}\``);
  const lines: string[] = [
    '# Format support',
    '',
    '<!-- Generated from packages/formats/src/registry.ts by `npm run docs:formats`. Do not edit by hand:',
    '     a test compares this file with the registry. -->',
    '',
    'BattleLens gives every format a support level. A format holds a level only when every criterion for',
    'that level is met. The registry in `packages/formats` is the source of this page, and a test fails',
    'when a format is at level 1 or above with an unmet criterion.',
    '',
    '## Levels',
    '',
    '| Level | Name | Meaning |',
    '| --- | --- | --- |',
    ...SUPPORT_LEVELS.map(
      (l) => `| ${l.level} | ${cell(l.name, `the name of level ${l.level}`)} | ${cell(l.meaning, `the meaning of level ${l.level}`)} |`,
    ),
    '',
    '## Level 1 criteria',
    '',
    'A format is promoted to level 1, mechanically validated, only when all of these are met. A criterion',
    'is marked met only after its test has passed at full-tier sizes (`npm run test:slow`) in CI on Windows',
    'and on Linux.',
    '',
    '| Criterion | Requirement |',
    '| --- | --- |',
    ...LEVEL1_CRITERIA.map((c) => `| ${c.id} | ${cell(c.description, `the description of criterion ${c.id}`)} |`),
    '',
    'Level 1 for a constructed-team format needs at least six distinct teams from at least two independent',
    'sources. The four handwritten fixture teams in this repository count as one source.',
    '',
    'Levels 2 to 4 have no criteria yet, so no format can be placed above level 1.',
    '',
    '## Current level of each format',
    '',
    '| Format | Teams | Level | Stage 0 target | Note |',
    '| --- | --- | --- | --- | --- |',
    ...entries.map(
      (f) =>
        `| \`${f.id}\` | ${f.teams} | ${levelLabel(f.level)} | ${levelLabel(f.stage0Target)} | ${cell(f.note ?? '', `the note of ${f.id}`)} |`,
    ),
    '',
    'The Stage 0 target is the highest level Stage 0 may give a format. Every format with a target of 0',
    'stays at level 0 in Stage 0, whatever its tests show.',
    '',
    `Level 1 targets in Stage 0: ${level1Targets.length > 0 ? level1Targets.join(', ') : 'none'}.`,
    '',
    '## Level 1 criteria met by each format',
    '',
    `| Format | ${LEVEL1_CRITERIA.map((c) => c.id).join(' | ')} |`,
    `| --- |${' --- |'.repeat(LEVEL1_CRITERIA.length)}`,
    ...entries.map(
      (f) => `| \`${f.id}\` |${LEVEL1_CRITERIA.map((c) => (f.level1[c.id] ? ' met |' : ' not met |')).join('')}`,
    ),
  ];
  return lines.join('\n') + '\n';
}
