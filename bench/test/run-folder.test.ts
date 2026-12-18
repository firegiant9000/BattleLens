import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RunRefusal,
  resumeRun,
  startRun,
  type RefusalReason,
  type RunEnv,
  type RunMatch,
  type RunOptions,
  type RunSpec,
} from '../suites/shared/run-folder.js';

const SPEC: RunSpec = {
  salt: 'salt-1',
  seedRange: 'reporting',
  matches: [
    { id: 'a-vs-b', label: 'player', pairs: 2 },
    { id: 'c-vs-d', label: 'oracle', pairs: 3 },
    { id: 'e-vs-f', label: 'player', pairs: 1 },
  ],
  settings: { K: 8, rule: 'x' },
};

const ENV: RunEnv = {
  commit: 'abc123',
  clean: true,
  node: 'v22.1.0',
  system: 'win32-x64',
  packages: { '@battlelens/arena': '1.0.0', '@battlelens/core': '1.0.0' },
};

/** A stand-in that plays tiny matches: one line per pair, and no time anywhere. */
function stand(match: RunMatch): string {
  return Array.from({ length: match.pairs }, (_, k) => `${match.id} pair ${k}\n`).join('');
}

let root: string;
let tick: number;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'run-folder-'));
  tick = 0;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function options(over: Partial<RunOptions> = {}): RunOptions {
  return {
    resultsRoot: root,
    name: 'run-1',
    spec: SPEC,
    env: ENV,
    now: () => `2026-01-01T00:00:0${tick++}.000Z`,
    playMatch: stand,
    ...over,
  };
}

/** Every file under both label folders except manifests, as name -> text. */
function resultFiles(base: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const label of ['player', 'oracle']) {
    const dir = join(base, label, 'run-1');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) {
      if (f === 'manifest.json') continue;
      out[`${label}/${f}`] = readFileSync(join(dir, f), 'utf8');
    }
  }
  return out;
}

async function stoppedRun(): Promise<void> {
  let played = 0;
  await expect(
    startRun(
      options({
        playMatch: (m) => {
          if (played++ === 1) throw new Error('stop');
          return stand(m);
        },
      }),
    ),
  ).rejects.toThrow('stop');
}

async function refusal(reason: RefusalReason, over: Partial<RunOptions>): Promise<void> {
  await stoppedRun();
  const manifests = () => ['player', 'oracle'].map((l) => readFileSync(join(root, l, 'run-1', 'manifest.json'), 'utf8'));
  const before = manifests();
  let played = 0;
  const err = await resumeRun(options({ ...over, playMatch: (m) => (played++, stand(m)) })).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(RunRefusal);
  expect((err as RunRefusal).reason).toBe(reason);
  expect(played).toBe(0);
  expect(manifests()).toEqual(before);
  // Refused: nothing was played and no summary exists.
  expect(existsSync(join(root, 'player', 'run-1', 'summary.json'))).toBe(false);
  expect(existsSync(join(root, 'oracle', 'run-1', 'summary.json'))).toBe(false);
}

describe('run folder: a stopped run', () => {
  it('writes each label to its own folder, one file per match, with a manifest and a summary', async () => {
    await startRun(options());
    const files = resultFiles(root);
    expect(Object.keys(files).sort()).toEqual([
      'oracle/c-vs-d.json',
      'oracle/summary.json',
      'player/a-vs-b.json',
      'player/e-vs-f.json',
      'player/summary.json',
    ]);
    expect(files['player/a-vs-b.json']).toBe('a-vs-b pair 0\na-vs-b pair 1\n');
    const manifest = JSON.parse(readFileSync(join(root, 'player', 'run-1', 'manifest.json'), 'utf8'));
    expect(manifest.salt).toBe('salt-1');
    expect(manifest.matches).toEqual(SPEC.matches);
  });

  it('a run stopped after its first match and resumed equals a run without a stop, byte for byte', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'run-folder-plain-'));
    try {
      await startRun(options({ resultsRoot: plain }));
      await stoppedRun();
      // The first match has its file, the rest do not, and there is no summary.
      expect(Object.keys(resultFiles(root))).toEqual(['player/a-vs-b.json']);
      await resumeRun(options());
      expect(resultFiles(root)).toEqual(resultFiles(plain));
      expect(Object.keys(resultFiles(root))).toContain('player/summary.json');
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('plays only the matches that have no file', async () => {
    await stoppedRun();
    const played: string[] = [];
    await resumeRun(options({ playMatch: (m) => (played.push(m.id), stand(m)) }));
    expect(played).toEqual(['c-vs-d', 'e-vs-f']);
  });

  it('computes the summary from the files, not from memory', async () => {
    await startRun(options({ summarise: (files) => files.map((f) => `${f.match.id}:${f.text.length}`).join('|') }));
    expect(readFileSync(join(root, 'player', 'run-1', 'summary.json'), 'utf8')).toBe('a-vs-b:28|e-vs-f:14');
    expect(readFileSync(join(root, 'oracle', 'run-1', 'summary.json'), 'utf8')).toBe('c-vs-d:42');
  });
});

describe('run folder: resume refusals', () => {
  it('refuses another commit', () => refusal('commit', { env: { ...ENV, commit: 'def456' } }));
  it('refuses another salt', () => refusal('salt', { spec: { ...SPEC, salt: 'salt-2' } }));
  it('refuses another seed range', () => refusal('seed-range', { spec: { ...SPEC, seedRange: 'tuning' } }));
  it('refuses another list', () =>
    refusal('list', { spec: { ...SPEC, matches: [...SPEC.matches.slice(0, 2), { id: 'g-vs-h', label: 'player', pairs: 1 }] } }));
  it('refuses another number of pairs', () =>
    refusal('pairs', {
      spec: { ...SPEC, matches: [{ ...SPEC.matches[0]!, pairs: 5 }, ...SPEC.matches.slice(1)] },
    }));
  it('refuses another setting', () => refusal('settings', { spec: { ...SPEC, settings: { K: 9, rule: 'x' } } }));
  it('refuses another version of Node', () => refusal('node', { env: { ...ENV, node: 'v22.2.0' } }));
  it('refuses another version of a package', () =>
    refusal('packages', { env: { ...ENV, packages: { ...ENV.packages, '@battlelens/core': '1.0.1' } } }));
  it('refuses a tree that is not clean', () => refusal('tree-not-clean', { env: { ...ENV, clean: false } }));

  it('refuses a run that has its summary', async () => {
    await startRun(options());
    const err = await resumeRun(options()).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RunRefusal);
    expect((err as RunRefusal).reason).toBe('finished');
  });
});

describe('run folder: files are whole or absent, and never overwritten', () => {
  it('a stopped write leaves no match file', async () => {
    await expect(
      startRun(
        options({
          renameFile: (from, to) => {
            if (to.endsWith('manifest.json')) return renameSync(from, to);
            throw new Error('disk gone');
          },
        }),
      ),
    ).rejects.toThrow('disk gone');
    const dir = join(root, 'player', 'run-1');
    expect(readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'manifest.json')).toEqual([]);
    expect(readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
  });

  it('a started run never overwrites a folder', async () => {
    await startRun(options());
    const before = resultFiles(root);
    await expect(startRun(options())).rejects.toMatchObject({ reason: 'exists' });
    expect(resultFiles(root)).toEqual(before);
  });

  it('resume never overwrites a match file', async () => {
    await stoppedRun();
    const file = join(root, 'player', 'run-1', 'a-vs-b.json');
    writeFileSync(file, 'kept\n');
    await resumeRun(options());
    expect(readFileSync(file, 'utf8')).toBe('kept\n');
  });

  it('resume of a run that was never started is refused', async () => {
    await expect(resumeRun(options())).rejects.toMatchObject({ reason: 'missing' });
  });
});

describe('run folder: fixes of review round 1', () => {
  it('a crash between two summaries is resumable and equals an unstopped run', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'run-folder-plain-'));
    try {
      await startRun(options({ resultsRoot: plain }));
      await expect(
        startRun(
          options({
            renameFile: (from, to) => {
              if (to.includes('oracle') && to.endsWith('summary.json')) throw new Error('crash');
              renameSync(from, to);
            },
          }),
        ),
      ).rejects.toThrow('crash');
      expect(existsSync(join(root, 'player', 'run-1', 'summary.json'))).toBe(true);
      expect(existsSync(join(root, 'oracle', 'run-1', 'summary.json'))).toBe(false);
      let played = 0;
      await resumeRun(options({ playMatch: (m) => (played++, stand(m)) }));
      expect(played).toBe(0);
      expect(resultFiles(root)).toEqual(resultFiles(plain));
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it.each(['Manifest', 'SUMMARY'])('refuses the reserved id %s in any case', async (id) => {
    const spec = { ...SPEC, matches: [{ id, label: 'player' as const, pairs: 1 }] };
    await expect(startRun(options({ spec }))).rejects.toThrow(/bad match id/);
  });

  it('refuses ids that differ only in case', async () => {
    const spec = {
      ...SPEC,
      matches: [
        { id: 'A', label: 'player' as const, pairs: 1 },
        { id: 'a', label: 'oracle' as const, pairs: 1 },
      ],
    };
    await expect(startRun(options({ spec }))).rejects.toThrow(/listed twice/);
  });

  it('resumes when a setting holds an undefined-valued key', async () => {
    const spec = { ...SPEC, settings: { K: 8, extra: undefined } };
    let played = 0;
    await expect(
      startRun(
        options({
          spec,
          playMatch: (m) => {
            if (played++ === 1) throw new Error('stop');
            return stand(m);
          },
        }),
      ),
    ).rejects.toThrow('stop');
    await resumeRun(options({ spec }));
    expect(existsSync(join(root, 'player', 'run-1', 'summary.json'))).toBe(true);
  });

  it('refuses a run name that leaves the results folder', async () => {
    await expect(startRun(options({ name: '../x' }))).rejects.toThrow(/bad run name/);
    await expect(resumeRun(options({ name: '../x' }))).rejects.toThrow(/bad run name/);
  });

  it('refuses a corrupt or foreign manifest with a refusal', async () => {
    await stoppedRun();
    writeFileSync(join(root, 'player', 'run-1', 'manifest.json'), '{not json');
    await expect(resumeRun(options())).rejects.toBeInstanceOf(RunRefusal);
    writeFileSync(join(root, 'player', 'run-1', 'manifest.json'), '{"salt":"salt-1"}');
    await expect(resumeRun(options())).rejects.toMatchObject({ reason: 'corrupt' });
  });
});

describe('run folder: fixes of review round 2', () => {
  it('replays a match whose file is empty or cut short, and ends equal to an uninterrupted run', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'run-folder-plain-'));
    try {
      await startRun(options({ resultsRoot: plain }));
      await stoppedRun();
      // a-vs-b is whole; make e-vs-f and c-vs-d bad files, as a crash could leave them.
      const half = join(root, 'player', 'run-1', 'e-vs-f.json');
      const empty = join(root, 'oracle', 'run-1', 'c-vs-d.json');
      writeFileSync(half, '{"a":');
      writeFileSync(empty, '');
      const played: string[] = [];
      await resumeRun(options({ playMatch: (m) => (played.push(m.id), stand(m)) }));
      expect(played).toEqual(['c-vs-d', 'e-vs-f']);
      expect(resultFiles(root)).toEqual(resultFiles(plain));
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it.each(['nul', 'CON', 'com1.x', 'lpt9', 'Aux.json'])('refuses the Windows device name %s as a match id and a run name', async (id) => {
    const spec = { ...SPEC, matches: [{ id, label: 'player' as const, pairs: 1 }] };
    await expect(startRun(options({ spec }))).rejects.toThrow(/bad match id/);
    await expect(startRun(options({ name: id }))).rejects.toThrow(/bad run name/);
  });

  it.each([[[null]], [[{}]], [[{ id: 'a', label: 'player' }]], [[{ id: 1, label: 'player', pairs: 1 }]]])(
    'refuses a manifest whose matches are %j with a corrupt refusal',
    async (matches) => {
      await stoppedRun();
      const path = join(root, 'player', 'run-1', 'manifest.json');
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      writeFileSync(path, JSON.stringify({ ...manifest, matches }));
      await expect(resumeRun(options())).rejects.toMatchObject({ reason: 'corrupt' });
    },
  );
});

describe('run folder: times', () => {
  it('the manifest keeps the start time and lists the resume times; no other file holds a time', async () => {
    await stoppedRun();
    await resumeRun(options());
    const manifest = JSON.parse(readFileSync(join(root, 'oracle', 'run-1', 'manifest.json'), 'utf8'));
    expect(manifest.startedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(manifest.resumedAt).toEqual(['2026-01-01T00:00:01.000Z']);
    for (const text of Object.values(resultFiles(root))) {
      expect(text).not.toMatch(/2026/);
    }
  });
});
