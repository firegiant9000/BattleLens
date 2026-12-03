import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// These tests give the command a small made-up source folder in place of experiments/round2, so they take a moment
// and read nothing under experiments/. The real re-run (`npm run repro:historical`) takes minutes and is its own
// CI step; it is never started from a test.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'repro-historical.mjs');

const PINNED = ['pokemon-showdown', '@smogon/calc', '@pkmn/client', '@pkmn/protocol', '@pkmn/data', '@pkmn/dex'];
const SCRIPTS: Array<[string, string]> = [
  ['exp/a_formats.js', 'out_a.txt'],
  ['exp/b_state.js', 'out_b.txt'],
  ['exp/b6_follow.js', 'out_b6.txt'],
  ['exp/g_differential.js', 'out_g1.txt'],
  ['exp/h_observable.js', 'out_h.txt'],
];

let dir: string;
let counter = 0;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'battlelens-historical-test-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function historicalWith(env: NodeJS.ProcessEnv, ...args: string[]) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', shell: false, timeout: 60_000, env });
  const stdout = r.stdout ?? '';
  return { status: r.status, stdout, output: stdout + (r.stderr ?? ''), lines: stdout.split(/\r?\n/).filter((l) => l !== '') };
}

const historical = (...args: string[]) => historicalWith(process.env, ...args);

/** The versions installed in this repository, which is what a correct source folder pins. */
function installedPins(): Record<string, string> {
  const pins: Record<string, string> = {};
  for (const name of PINNED) {
    const file = path.join(repoRoot, 'node_modules', ...name.split('/'), 'package.json');
    pins[name] = (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
  }
  return pins;
}

interface Source {
  /** The JavaScript of exp/a_formats.js. */
  code: string;
  /** The text of out_a.txt, or undefined for no capture file. */
  capture: string | undefined;
  pins?: Record<string, string>;
  /** Further files, by path relative to the source folder. */
  files?: Record<string, string>;
}

/** Writes a source folder holding one script and its capture, and returns its path. */
function makeSource({ code, capture, pins = installedPins(), files = {} }: Source): string {
  const source = path.join(dir, `source-${counter++}`);
  mkdirSync(path.join(source, 'exp'), { recursive: true });
  writeFileSync(path.join(source, 'package.json'), JSON.stringify({ dependencies: pins }));
  writeFileSync(path.join(source, 'exp', 'a_formats.js'), code);
  if (capture !== undefined) writeFileSync(path.join(source, 'out_a.txt'), capture);
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(source, ...file.split('/')), text);
  return source;
}

const runOne = (source: string, ...more: string[]) => historical('--source', source, '--only', 'exp/a_formats.js', ...more);

const filesIn = (folder: string) => (readdirSync(folder, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, '/')).sort();

const PRINTS = "console.log('A: 16 assertions passed');\nconsole.log('  idle: ' + 7 + ' playouts/s over 40 games, ' + 3.25 + ' ms each');\n";
const CAPTURE = 'A: 16 assertions passed\n  idle: 18.4 playouts/s over 40 games, 0.4 ms each\nexit 0\n';

describe('repro:historical', { timeout: 90_000 }, () => {
  it('passes when the fresh output equals the capture apart from timing values and the exit trailer', () => {
    const r = runOne(makeSource({ code: PRINTS, capture: CAPTURE }));
    expect(r.lines.at(-1)).toBe('repro:historical: OK, all 1 script(s) match their captured output');
    expect(r.status).toBe(0);
    expect(r.lines.find((l) => l.includes('exp/a_formats.js'))).toMatch(/^ {2}PASS .* exit 0 {2}2 lines compared with out_a\.txt, 0 differ/);
  });

  it('passes with a capture that has CRLF line endings', () => {
    const r = runOne(makeSource({ code: PRINTS, capture: CAPTURE.replace(/\n/g, '\r\n') }));
    expect(r.status).toBe(0);
  });

  it('exits non-zero when one character of the capture is altered, and prints the first differing line', () => {
    const r = runOne(makeSource({ code: PRINTS, capture: CAPTURE.replace('16 assertions', '15 assertions') }));
    expect(r.status).toBe(1);
    expect(r.lines.find((l) => l.includes('exp/a_formats.js'))).toMatch(/^ {2}FAIL .* 1 differ/);
    expect(r.stdout).toContain('first difference, line 1 after normalisation');
    expect(r.stdout).toContain('captured: "A: 15 assertions passed"');
    expect(r.stdout).toContain('re-run:   "A: 16 assertions passed"');
    expect(r.lines.at(-1)).toBe('repro:historical: FAILED, 1 of 1 script(s) failed: exp/a_formats.js');
  });

  it('still compares the rest of a timing line', () => {
    const r = runOne(makeSource({ code: PRINTS, capture: CAPTURE.replace('over 40 games', 'over 41 games') }));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('first difference, line 2 after normalisation');
  });

  it('fails when the script prints a line the capture does not have', () => {
    const r = runOne(makeSource({ code: `${PRINTS}console.log('one more');\n`, capture: CAPTURE }));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('captured: (no such line)');
    expect(r.stdout).toContain('re-run:   "one more"');
  });

  it('fails when the script exits non-zero even though its output matches', () => {
    const r = runOne(makeSource({ code: `${PRINTS}process.exitCode = 3;\n`, capture: CAPTURE }));
    expect(r.status).toBe(1);
    expect(r.lines.find((l) => l.includes('exp/a_formats.js'))).toMatch(/^ {2}FAIL .* exit 3 .* 0 differ/);
    expect(r.lines.at(-1)).toBe('repro:historical: FAILED, 1 of 1 script(s) failed: exp/a_formats.js');
  });

  it('captures stdout and stderr together, in the order written', () => {
    const code = "console.log('first');\nconsole.error('second');\nconsole.log('third');\nprocess.exit(0);\n";
    const r = runOne(makeSource({ code, capture: 'first\nsecond\nthird\n' }));
    expect(r.status).toBe(0);
  });

  it('lets the script load a pinned package from the repository, although the copy has no node_modules', () => {
    const code = "require('@smogon/calc');\nconsole.log('loaded');\n";
    const r = runOne(makeSource({ code, capture: 'loaded\n' }));
    expect(r.output).not.toContain('Cannot find module');
    expect(r.status).toBe(0);
  });

  it('runs the script in a copy: what the script writes does not appear in the source folder', () => {
    const code =
      "const fs = require('node:fs');\nconst path = require('node:path');\n" +
      "fs.writeFileSync('written-in-cwd.txt', 'x');\n" +
      "fs.writeFileSync(path.join(__dirname, 'written-beside-script.txt'), 'x');\n" +
      "fs.writeFileSync(path.join(__dirname, '..', 'out_a.txt'), 'overwritten');\n" +
      "console.log('done');\n";
    const source = makeSource({ code, capture: 'done\n' });
    const before = filesIn(source);
    const r = runOne(source);
    expect(r.status).toBe(0);
    expect(filesIn(source)).toEqual(before);
    expect(readFileSync(path.join(source, 'out_a.txt'), 'utf8')).toBe('done\n');
  });

  it('runs all five scripts, two at a time, and names every failing one in the order of the list', () => {
    const prints = (text: string) => `console.log(${JSON.stringify(text)});\n`;
    const source = makeSource({
      code: prints('a'),
      capture: 'a\n',
      files: {
        'exp/b_state.js': prints('b as re-run'),
        'out_b.txt': 'b as captured\n',
        'exp/b6_follow.js': prints('b6'),
        'out_b6.txt': 'b6\n',
        'exp/g_differential.js': prints('g'),
        'out_g1.txt': 'g\n',
        'exp/h_observable.js': `${prints('h')}process.exitCode = 2;\n`,
        'out_h.txt': 'h\n',
      },
    });
    const r = historical('--source', source, '--concurrency', '2');
    expect(r.status).toBe(1);
    const row = (name: string) => r.lines.find((l) => l.includes(` ${name} `)) ?? '';
    expect(row('exp/a_formats.js')).toMatch(/^ {2}PASS .* with out_a\.txt, 0 differ/);
    expect(row('exp/b_state.js')).toMatch(/^ {2}FAIL .* exit 0 .* with out_b\.txt, 1 differ/);
    expect(row('exp/b6_follow.js')).toMatch(/^ {2}PASS .* with out_b6\.txt, 0 differ/);
    expect(row('exp/g_differential.js')).toMatch(/^ {2}PASS .* with out_g1\.txt, 0 differ/);
    expect(row('exp/h_observable.js')).toMatch(/^ {2}FAIL .* exit 2 .* with out_h\.txt, 0 differ/);
    expect(r.stdout).toContain('captured: "b as captured"');
    expect(r.stdout).toContain('re-run:   "b as re-run"');
    expect(r.lines.at(-1)).toBe('repro:historical: FAILED, 2 of 5 script(s) failed: exp/b_state.js, exp/h_observable.js');
  });

  it('fails without running a script when a node_modules folder above the copy would be loaded in place of the checked one', () => {
    // Node looks in every node_modules folder above a script before NODE_PATH. The temporary directory is moved
    // under a folder that has a node_modules of its own, holding a package with the name of a pinned one.
    const above = path.join(dir, `shadow-${counter++}`);
    const temp = path.join(above, 'tmp');
    const shadow = path.join(above, 'node_modules', '@smogon', 'calc');
    mkdirSync(temp, { recursive: true });
    mkdirSync(shadow, { recursive: true });
    writeFileSync(path.join(shadow, 'package.json'), JSON.stringify({ name: '@smogon/calc', version: '9.9.9', main: 'index.js' }));
    writeFileSync(path.join(shadow, 'index.js'), 'module.exports = {};\n');
    const marker = path.join(dir, `marker-${counter++}.txt`);
    const code = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log('ran');\n`;
    const env = { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp };
    const r = historicalWith(env, '--source', makeSource({ code, capture: 'ran\n' }), '--only', 'exp/a_formats.js');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('the scripts would not load the checked packages; no script was run');
    expect(r.stdout).toMatch(/@smogon\/calc: a script in the copy would load .*shadow-\d+/);
    expect(r.stdout).not.toContain('PASS');
    expect(existsSync(marker)).toBe(false);
    // The temporary copy was removed although the command stopped early.
    expect(readdirSync(temp)).toEqual([]);
  });

  it('removes its temporary folder after a run', () => {
    const temp = path.join(dir, `temp-${counter++}`);
    mkdirSync(temp);
    const env = { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp };
    const r = historicalWith(env, '--source', makeSource({ code: PRINTS, capture: CAPTURE }), '--only', 'exp/a_formats.js');
    expect(r.status).toBe(0);
    expect(readdirSync(temp)).toEqual([]);
  });

  describe('a version that differs from the pin: exit 1 and no script run', () => {
    // The script would write this file. Its absence shows that nothing was started.
    const wouldRun = (marker: string) => `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log('ran');\n`;

    it('an installed version that is not the pinned one', () => {
      const marker = path.join(dir, `marker-${counter++}.txt`);
      const pins = { ...installedPins(), '@pkmn/dex': '0.0.1' };
      const r = runOne(makeSource({ code: wouldRun(marker), capture: 'ran\n', pins }));
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('the installed versions differ from the round-2 pins; no script was run');
      expect(r.stdout).toContain(`@pkmn/dex: round 2 pinned 0.0.1, installed ${installedPins()['@pkmn/dex']}`);
      expect(existsSync(marker)).toBe(false);
    });

    it('one of the six packages missing from the pins', () => {
      const marker = path.join(dir, `marker-${counter++}.txt`);
      const { 'pokemon-showdown': _dropped, ...pins } = installedPins();
      const r = runOne(makeSource({ code: wouldRun(marker), capture: 'ran\n', pins }));
      expect(r.status).toBe(1);
      expect(r.stdout).toMatch(/pokemon-showdown: .* does not pin it/);
      expect(existsSync(marker)).toBe(false);
    });

    it('a pinned package that is not installed', () => {
      const marker = path.join(dir, `marker-${counter++}.txt`);
      const pins = { ...installedPins(), 'battlelens-no-such-package': '1.0.0' };
      const r = runOne(makeSource({ code: wouldRun(marker), capture: 'ran\n', pins }));
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('battlelens-no-such-package: round 2 pinned 1.0.0, installed not installed');
      expect(existsSync(marker)).toBe(false);
    });
  });

  describe('exit 2 and nothing run', () => {
    const cases: Array<[string, (source: string) => string[]]> = [
      ['an unknown option', (s) => ['--source', s, '--bogus']],
      ['--only naming a script that is not one of the five', (s) => ['--source', s, '--only', 'exp/e_matches.js']],
      ['--only without a value', (s) => ['--source', s, '--only']],
      ['--only given twice', (s) => ['--source', s, '--only', 'exp/a_formats.js', '--only', 'exp/a_formats.js']],
      ['a capture that holds no output', (s) => ['--source', makeSource({ code: readFileSync(path.join(s, 'exp', 'a_formats.js'), 'utf8'), capture: '\nexit 0\n' }), '--only', 'exp/a_formats.js']],
      ['--concurrency 0', (s) => ['--source', s, '--only', 'exp/a_formats.js', '--concurrency', '0']],
      ['--concurrency that is not a number', (s) => ['--source', s, '--only', 'exp/a_formats.js', '--concurrency', 'two']],
      ['a source folder that does not exist', (s) => ['--source', path.join(s, 'missing'), '--only', 'exp/a_formats.js']],
      ['a capture that does not exist', (s) => ['--source', s, '--only', 'exp/b_state.js']],
    ];

    it.each(cases)('%s', (_label, makeArgs) => {
      const marker = path.join(dir, `marker-${counter++}.txt`);
      const code = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\nconsole.log('ran');\n`;
      const r = historical(...makeArgs(makeSource({ code, capture: 'ran\n' })));
      expect(r.status).toBe(2);
      expect(r.stdout).not.toContain('PASS');
      expect(r.stdout).not.toContain('FAIL');
      expect(existsSync(marker)).toBe(false);
    });
  });

  it('--list names the five round-2 scripts with their captures, and package.json starts this script', () => {
    const r = historical('--list');
    expect(r.status).toBe(0);
    const steps = JSON.parse(r.stdout) as Array<{ script: string; capture: string }>;
    expect(steps.map((s) => [s.script, s.capture])).toEqual(SCRIPTS);

    const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['repro:historical']).toBe('node scripts/repro-historical.mjs');
  });
});
