import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const packagesDir = path.join(repoRoot, 'packages');

/** Parses the 'May import' table under 'Packages importing packages' into package name -> sorted package names. */
function parseMayImportTable(): Map<string, string[]> {
  const lines = readFileSync(path.join(repoRoot, 'docs', 'ARCHITECTURE.md'), 'utf8').split(/\r?\n/);
  const heading = lines.findIndex((l) => l.includes('Packages importing packages'));
  expect(heading, 'heading "Packages importing packages" not found').toBeGreaterThanOrEqual(0);
  const header = lines.findIndex((l, i) => i > heading && /^\|\s*Package\s*\|\s*May import\s*\|/.test(l));
  expect(header, 'table header "Package | May import" not found').toBeGreaterThan(heading);
  const rows = new Map<string, string[]>();
  // header + separator, then rows until the first line that is not a table row
  for (let i = header + 2; i < lines.length && lines[i].startsWith('|'); i++) {
    const cells = lines[i].split('|').slice(1, -1).map((c) => c.trim());
    expect(cells, `malformed row: ${lines[i]}`).toHaveLength(2);
    const name = cells[0].replace(/`/g, '');
    expect(rows.has(name), `duplicate row for ${name}`).toBe(false);
    const imports = cells[1] === '`none`' || cells[1] === 'none'
      ? []
      : cells[1].split(',').map((s) => s.trim().replace(/`/g, ''));
    rows.set(name, imports.sort());
  }
  return rows;
}

const table = parseMayImportTable();
const folders = readdirSync(packagesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

/** The @battlelens/* names in the package's `dependencies` (the doc's "may import" means runtime imports, so
 * devDependencies and peerDependencies are not counted), without the scope. */
function internalDependencies(folder: string): string[] {
  const pkg = JSON.parse(readFileSync(path.join(packagesDir, folder, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  return Object.keys(pkg.dependencies ?? {})
    .filter((n) => n.startsWith('@battlelens/'))
    .map((n) => n.slice('@battlelens/'.length))
    .sort();
}

describe('docs/ARCHITECTURE.md "May import" table matches the packages', () => {
  it('has one row per package folder', () => {
    expect([...table.keys()].sort()).toEqual(folders);
  });

  it.each(folders)('%s: @battlelens/* dependencies equal its row', (folder) => {
    expect(table.has(folder), `no row for ${folder}`).toBe(true);
    expect(internalDependencies(folder)).toEqual(table.get(folder));
  });
});
