import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'repro.mjs');

type Step = { name: string; command: string[] };

let dir: string;
let counter = 0;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'battlelens-repro-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function repro(...args: string[]) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', shell: false });
  const stdout = r.stdout ?? '';
  return { status: r.status, stdout, output: stdout + (r.stderr ?? ''), lines: stdout.split(/\r?\n/).filter((l) => l !== '') };
}

function writeSteps(content: unknown): string {
  const file = path.join(dir, `steps-${counter++}.json`);
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}

function runSteps(steps: unknown) {
  return repro('--steps', writeSteps(steps));
}

const node = (code: string, ...rest: string[]) => [process.execPath, '-e', code, ...rest];
// The child joins the marker from two halves, so the text appears in the output only if the child really ran
// (the runner echoes each command line, which holds the halves but never the joined marker).
const say = (marker: string): Step['command'] => {
  const mid = Math.ceil(marker.length / 2);
  return node(`console.log(${JSON.stringify(marker.slice(0, mid))} + ${JSON.stringify(marker.slice(mid))})`);
};

/** The summary row for a step: its name followed by its result. */
function summaryRow(lines: string[], name: string): string | undefined {
  return lines.find((l) => l.startsWith(`  ${name} `));
}

describe('repro runner', () => {
  it('exits non-zero and names the step when a step fails (the runner self-test)', () => {
    const r = runSteps([
      { name: 'first', command: say('MARKER-first') },
      { name: 'broken-on-purpose', command: node('process.exit(3)') },
      { name: 'after', command: say('MARKER-after') },
    ]);
    expect(r.status).toBe(1);
    // The children inherit stdio, so this also shows their output is captured through the outer pipes.
    expect(r.lines).toContain('MARKER-first');
    expect(r.lines).toContain('MARKER-after');
    expect(summaryRow(r.lines, 'broken-on-purpose')).toMatch(/FAILED \(exit 3\)/);
    expect(summaryRow(r.lines, 'first')).toMatch(/ ok /);
    expect(summaryRow(r.lines, 'after')).toMatch(/ ok /);
    expect(r.lines.at(-1)).toBe('repro: FAILED, 1 of 3 steps failed: broken-on-purpose');
  });

  it('exits 0 when every step passes', () => {
    const r = runSteps([
      { name: 'one', command: say('a') },
      { name: 'two', command: say('b') },
    ]);
    expect(r.status).toBe(0);
    expect(r.lines.at(-1)).toBe('repro: OK, 2 steps passed');
  });

  it('names every failing step when two of three fail', () => {
    const r = runSteps([
      { name: 'bad-one', command: node('process.exit(1)') },
      { name: 'good', command: say('a') },
      { name: 'bad-two', command: node('process.exit(4)') },
    ]);
    expect(r.status).toBe(1);
    expect(r.lines.at(-1)).toBe('repro: FAILED, 2 of 3 steps failed: bad-one, bad-two');
    expect(summaryRow(r.lines, 'bad-two')).toMatch(/FAILED \(exit 4\)/);
  });

  it('reports an executable that does not exist and still runs the next step', () => {
    const r = runSteps([
      { name: 'missing', command: [path.join(dir, 'no-such-executable')] },
      { name: 'later', command: say('MARKER-later') },
    ]);
    expect(r.status).toBe(1);
    expect(summaryRow(r.lines, 'missing')).toContain('FAILED (could not start: ENOENT)');
    expect(r.lines).toContain('MARKER-later');
    expect(r.lines.at(-1)).toBe('repro: FAILED, 1 of 2 steps failed: missing');
  });

  it('starts steps without a shell, so metacharacters reach the child literally', () => {
    const args = ['a && b', '$HOME', '%PATH%', 'x | y', '"q"'];
    const r = runSteps([{ name: 'argv', command: node('console.log(JSON.stringify(process.argv.slice(1)))', ...args) }]);
    expect(r.status).toBe(0);
    const line = r.lines.find((l) => l.startsWith('[')) ?? '';
    expect(JSON.parse(line)).toEqual(args);
  });

  describe('exit 2 and nothing run', () => {
    // Every would-be step writes a marker file; a run would leave it behind.
    function wouldRun(marker: string): Step {
      return {
        name: 'marker',
        command: node('require("node:fs").writeFileSync(process.argv[1], "ran")', marker),
      };
    }

    const cases: Array<[string, (marker: string) => string[]]> = [
      ['a steps file that is not JSON', () => ['--steps', writeSteps('{ not json')]],
      ['a steps file that is not an array', (m) => ['--steps', writeSteps({ steps: [wouldRun(m)] })]],
      ['an empty array', () => ['--steps', writeSteps([])]],
      ['an entry without a name', (m) => ['--steps', writeSteps([wouldRun(m), { command: say('x') }])]],
      ['an entry with an empty command', (m) => ['--steps', writeSteps([wouldRun(m), { name: 'empty', command: [] }])]],
      ['a command holding a non-string', (m) => ['--steps', writeSteps([wouldRun(m), { name: 'num', command: [process.execPath, 1] }])]],
      ['duplicate names', (m) => ['--steps', writeSteps([wouldRun(m), wouldRun(m)])]],
      ['an empty executable', () => ['--steps', writeSteps([{ name: 'blank', command: [''] }])]],
      ['a NUL character in an argument', () => ['--steps', writeSteps([{ name: 'nul', command: [process.execPath, 'a\0b'] }])]],
      ['--steps without a value', () => ['--steps']],
      ['--steps followed by an option', () => ['--steps', '--full']],
      ['a steps file that does not exist', () => ['--steps', path.join(dir, 'does-not-exist.json')]],
      ['--steps together with --full', (m) => ['--steps', writeSteps([wouldRun(m)]), '--full']],
      ['an unknown option', (m) => ['--steps', writeSteps([wouldRun(m)]), '--bogus']],
    ];

    it.each(cases)('%s', (_label, makeArgs) => {
      const marker = path.join(dir, `marker-${counter++}.txt`);
      const r = repro(...makeArgs(marker));
      expect(r.status).toBe(2);
      expect(r.stdout).not.toContain('repro: step');
      expect(existsSync(marker)).toBe(false);
    });
  });

  it('says --steps needs a file when its value looks like an option', () => {
    const r = repro('--steps', '--full');
    expect(r.status).toBe(2);
    expect(r.output).toContain('--steps needs a file');
  });

  it('--list and --list --full name the built-in steps in order and match package.json', () => {
    const entryOf = (c: string[]) => c.slice(0, 2);
    const cases: Array<[string[], string, string[]]> = [
      [['--list'], 'tests (smoke tier)', ['run']],
      [['--list', '--full'], 'tests (full tier)', ['run', '--config', 'vitest.slow.config.ts']],
    ];
    for (const [args, testsName, testsArgs] of cases) {
      const r = repro(...args);
      expect(r.status).toBe(0);
      const steps = JSON.parse(r.stdout) as Step[];
      expect(steps.map((s) => s.name)).toEqual(['typecheck', testsName, 'verify-preserved', 'check-boundaries']);
      for (const s of steps) expect(s.command[0]).toBe(process.execPath);
      expect(steps[0]!.command.slice(2)).toEqual(['-p', 'tsconfig.json']);
      expect(steps[1]!.command.slice(2)).toEqual(testsArgs);
      expect(steps[2]!.command.slice(1)).toEqual(['scripts/verify-preserved.mjs']);
      expect(steps[3]!.command.slice(1)).toEqual(['scripts/check-boundaries.mjs']);
      expect(existsSync(entryOf(steps[0]!.command)[1]!)).toBe(true);
      expect(existsSync(entryOf(steps[1]!.command)[1]!)).toBe(true);
    }

    // The runner repeats these package.json commands. If one changes, change repro.mjs too, and the other way round.
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.typecheck).toBe('tsc -p tsconfig.json');
    expect(pkg.scripts.test).toBe('vitest run');
    expect(pkg.scripts['test:slow']).toBe('vitest run --config vitest.slow.config.ts');
    expect(pkg.scripts['verify:preserved']).toBe('node scripts/verify-preserved.mjs');
    expect(pkg.scripts['check:boundaries']).toBe('node scripts/check-boundaries.mjs');
  });
});
