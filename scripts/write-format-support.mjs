// Writes docs/FORMAT_SUPPORT.md from the format registry. Run it with `npm run docs:formats` after
// changing packages/formats/src/registry.ts. A test compares the committed file with the registry.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMATS, registryProblems, renderFormatSupport } from '../packages/formats/src/index.ts';

const problems = registryProblems(FORMATS);
if (problems.length > 0) {
  for (const problem of problems) console.error(`write-format-support: ${problem}`);
  console.error('write-format-support: the registry is inconsistent; docs/FORMAT_SUPPORT.md was not written');
  process.exit(1);
}

const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'FORMAT_SUPPORT.md');
writeFileSync(target, renderFormatSupport(FORMATS));
console.log(`write-format-support: wrote ${target}`);
