import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildResultManifest, toSeed } from '../src/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const rootPackage = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
  devDependencies: Record<string, string>;
};

const input = {
  repoRoot,
  command: ['node', 'bench/suites/throughput/run.mjs', '--games', '10'],
  seeds: { battle: toSeed([1, 2, 3, 4]), teams: [toSeed([5, 6, 7, 8]), toSeed([9, 10, 11, 12])] },
  packages: ['typescript', 'vitest', '@types/node'],
};

describe('buildResultManifest', () => {
  it('records the command and the seeds it was given', () => {
    const manifest = buildResultManifest(input);
    expect(manifest.command).toEqual(['node', 'bench/suites/throughput/run.mjs', '--games', '10']);
    expect(manifest.seeds).toEqual({
      battle: [1, 2, 3, 4],
      teams: [
        [5, 6, 7, 8],
        [9, 10, 11, 12],
      ],
    });
  });

  it('records the commit that is checked out in the repository', () => {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', shell: false });
    expect(head.status).toBe(0);
    const manifest = buildResultManifest(input);
    expect(manifest.git.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.git.commit).toBe(head.stdout.trim());
  });

  it('records whether the working tree differs from that commit', () => {
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8', shell: false });
    expect(status.status).toBe(0);
    expect(buildResultManifest(input).git.dirty).toBe(status.stdout.trim() !== '');
  });

  it('is not misled by git variables in the environment, as set inside a git hook', () => {
    const expected = buildResultManifest(input).git;
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'battlelens-manifest-'));
    const names = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'] as const;
    const saved = names.map((name) => process.env[name]);
    process.env['GIT_DIR'] = path.join(elsewhere, 'no-such-repository');
    process.env['GIT_WORK_TREE'] = elsewhere;
    process.env['GIT_INDEX_FILE'] = path.join(elsewhere, 'no-such-index');
    try {
      expect(buildResultManifest(input).git).toEqual(expected);
    } finally {
      names.forEach((name, i) => {
        if (saved[i] === undefined) delete process.env[name];
        else process.env[name] = saved[i];
      });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('records the installed version of each requested package', () => {
    const manifest = buildResultManifest(input);
    // The root package.json pins exact versions, so the installed version must equal the pin.
    expect(manifest.packages).toEqual({
      typescript: rootPackage.devDependencies['typescript'],
      vitest: rootPackage.devDependencies['vitest'],
      '@types/node': rootPackage.devDependencies['@types/node'],
    });
  });

  it('records the operating system, the processor and the Node version', () => {
    const manifest = buildResultManifest(input);
    expect(manifest.os.platform).toBe(process.platform);
    expect(manifest.os.arch).toBe(process.arch);
    expect(manifest.os.release).not.toBe('');
    expect(manifest.cpu.model).not.toBe('');
    expect(Number.isInteger(manifest.cpu.logicalCores)).toBe(true);
    expect(manifest.cpu.logicalCores).toBeGreaterThanOrEqual(1);
    expect(manifest.node).toBe(process.version);
  });

  it('stamps the manifest with a UTC time in ISO 8601 form', () => {
    // The shape is checked, never the value: no assertion depends on the clock.
    expect(buildResultManifest(input).createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('is plain data that survives a round trip through JSON', () => {
    const manifest = buildResultManifest(input);
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest);
  });

  it('throws, naming the package, when a requested package is not installed', () => {
    expect(() => buildResultManifest({ ...input, packages: ['typescript', 'not-a-real-package'] })).toThrow(
      /not-a-real-package/,
    );
  });

  it('throws, naming the package, when an installed package.json cannot be parsed', () => {
    const fake = mkdtempSync(path.join(tmpdir(), 'battlelens-manifest-'));
    try {
      mkdirSync(path.join(fake, 'node_modules', 'broken'), { recursive: true });
      writeFileSync(path.join(fake, 'node_modules', 'broken', 'package.json'), '{ "version": ');
      expect(() => buildResultManifest({ ...input, repoRoot: fake, packages: ['broken'] })).toThrow(
        /package broken: .*cannot be parsed/,
      );
    } finally {
      rmSync(fake, { recursive: true, force: true });
    }
  });

  it('throws when the directory is inside a repository but is not its top level', () => {
    // Git would answer from the enclosing repository, so the manifest would describe the wrong tree.
    expect(() => buildResultManifest({ ...input, repoRoot: path.join(repoRoot, 'packages'), packages: [] })).toThrow(
      /is not the top level of a git repository/,
    );
  });

  it('throws when the directory is not the top level of any git repository', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'battlelens-manifest-'));
    try {
      // Outside every repository git itself fails. If the temporary folder happens to sit inside some
      // repository (a home folder under version control), the top-level check fails instead.
      expect(() => buildResultManifest({ ...input, repoRoot: outside, packages: [] })).toThrow(
        /git rev-parse --show-toplevel failed|is not the top level of a git repository/,
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
