import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Only the three documents that describe the commands as they exist now. The stage spec files and the decision
// records are left out on purpose: they name planned scripts that do not exist yet.
const docs = ['README.md', 'docs/REPRODUCING.md', 'docs/ARCHITECTURE.md'];

const packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const scriptNames = new Set(Object.keys(packageJson.scripts));

/** Every script name written as `npm run <name>`. A ':' or '-' left at the end of the name (sentence
 * punctuation) is not part of it. */
function npmRunNames(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/npm run ([A-Za-z0-9:-]+)/g)) {
    names.push(match[1]!.replace(/[:-]+$/, ''));
  }
  return names;
}

describe('npm run references in the documents', () => {
  it('package.json has scripts to compare against', () => {
    expect(scriptNames.size).toBeGreaterThan(0);
  });

  for (const doc of docs) {
    describe(doc, () => {
      const names = npmRunNames(readFileSync(path.join(repoRoot, doc), 'utf8'));

      it('contains at least one npm run reference', () => {
        expect(names.length, `${doc} has no "npm run <name>" reference`).toBeGreaterThan(0);
      });

      it('names only scripts that exist in package.json', () => {
        const missing = [...new Set(names)].filter((name) => !scriptNames.has(name));
        expect(missing, `${doc} names npm scripts missing from package.json: ${missing.join(', ')}`).toEqual([]);
      });
    });
  }
});
