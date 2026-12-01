// Verifies the preserved experiment bundles against experiments/MANIFEST.sha256.
//
//   node scripts/verify-preserved.mjs [experimentsDir]          verify (default: <repo>/experiments)
//   node scripts/verify-preserved.mjs --init [experimentsDir]   write the manifest once; refuses to overwrite
//
// Exit codes: 0 every file matches and nothing is missing or extra; 1 verification failed;
// 2 the check could not run (no manifest, malformed manifest, bad arguments).
//
// The manifest lists every file under round1/, round2/ and round3/ as "<sha256>  <path>", with forward
// slashes and LF line endings, sorted by path. Run `sha256sum -c MANIFEST.sha256` inside experiments/
// for an independent check. This script never writes inside experiments/ unless --init is given.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MANIFEST = 'MANIFEST.sha256';
const ROUNDS = ['round1', 'round2', 'round3'];
const TOP_LEVEL = new Set([...ROUNDS, MANIFEST, 'README.md']);

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Every file under dir, as forward-slash paths relative to base. Anything that is not a file or folder is a problem. */
function listFiles(base, rel, problems) {
  const out = [];
  for (const entry of readdirSync(path.join(base, ...rel.split('/')), { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(base, child, problems));
    else if (entry.isFile()) out.push(child);
    else problems.push(`UNSUPPORTED  ${child} (not a regular file or folder)`);
  }
  return out;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function hashTree(base, problems) {
  const hashes = new Map();
  for (const round of ROUNDS) {
    if (!existsSync(path.join(base, round))) {
      problems.push(`MISSING      ${round}/ (folder)`);
      continue;
    }
    for (const rel of listFiles(base, round, problems)) hashes.set(rel, sha256(path.join(base, ...rel.split('/'))));
  }
  return hashes;
}

function parseManifest(text) {
  const listed = new Map();
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  lines.forEach((line, i) => {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!m) throw new Error(`${MANIFEST} line ${i + 1} is malformed: ${JSON.stringify(line)}`);
    if (listed.has(m[2])) throw new Error(`${MANIFEST} lists ${m[2]} twice`);
    listed.set(m[2], m[1]);
  });
  if (listed.size === 0) throw new Error(`${MANIFEST} lists no files`);
  return listed;
}

const args = process.argv.slice(2);
const init = args.includes('--init');
const positional = args.filter((a) => a !== '--init');
if (positional.length > 1 || positional.some((a) => a.startsWith('--'))) {
  console.error('usage: node scripts/verify-preserved.mjs [--init] [experimentsDir]');
  process.exit(2);
}
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = positional[0] ? path.resolve(positional[0]) : path.join(repoRoot, 'experiments');
const manifestPath = path.join(base, MANIFEST);

if (init) {
  if (existsSync(manifestPath)) {
    console.error(`verify-preserved: ${manifestPath} already exists; the manifest is written once and never regenerated`);
    process.exit(2);
  }
  const problems = [];
  const hashes = hashTree(base, problems);
  if (problems.length) {
    console.error(`verify-preserved: cannot write a manifest\n  ${problems.join('\n  ')}`);
    process.exit(2);
  }
  const body = [...hashes.keys()].sort(byCodeUnit).map((rel) => `${hashes.get(rel)}  ${rel}\n`).join('');
  writeFileSync(manifestPath, body, { flag: 'wx' });
  console.log(`verify-preserved: wrote ${hashes.size} entries to ${manifestPath}`);
  process.exit(0);
}

if (!existsSync(manifestPath)) {
  console.error(`verify-preserved: ${manifestPath} not found`);
  process.exit(2);
}
let listed;
try {
  listed = parseManifest(readFileSync(manifestPath, 'utf8'));
} catch (e) {
  console.error(`verify-preserved: ${e.message}`);
  process.exit(2);
}

const problems = [];
for (const entry of readdirSync(base)) {
  if (!TOP_LEVEL.has(entry)) problems.push(`UNEXPECTED   ${entry} (only ${[...TOP_LEVEL].join(', ')} belong in experiments/)`);
}
const actual = hashTree(base, problems);
for (const [rel, want] of listed) {
  const got = actual.get(rel);
  if (got === undefined) problems.push(`MISSING      ${rel}`);
  else if (got !== want) problems.push(`MODIFIED     ${rel}`);
}
for (const rel of actual.keys()) {
  if (!listed.has(rel)) problems.push(`UNLISTED     ${rel}`);
}

if (problems.length) {
  console.log(`verify-preserved: FAILED, ${problems.length} problem(s) in ${base}`);
  for (const p of problems.sort(byCodeUnit)) console.log(`  ${p}`);
  process.exit(1);
}
console.log(`verify-preserved: OK, ${listed.size} files match ${MANIFEST}`);
