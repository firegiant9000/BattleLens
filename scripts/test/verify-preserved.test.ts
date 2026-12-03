import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repoRoot, 'scripts', 'verify-preserved.mjs');

function verify(...args: string[]) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', shell: false, timeout: 25_000 });
  return { status: r.status, output: r.stdout + r.stderr };
}

describe('verify-preserved', () => {
  let copy: string;
  let victim: string;
  let original: Buffer;

  beforeAll(() => {
    // Mutations happen in a temporary copy. Nothing in this file writes inside experiments/.
    copy = mkdtempSync(path.join(tmpdir(), 'battlelens-preserved-'));
    cpSync(path.join(repoRoot, 'experiments'), copy, { recursive: true });
    victim = path.join(copy, 'round2', 'out_a.txt');
    original = readFileSync(victim);
  });

  afterAll(() => {
    rmSync(copy, { recursive: true, force: true });
  });

  // It hashes all 88 preserved files in a child process. The timeout leaves room for a loaded machine.
  it('passes on an untouched copy', { timeout: 30_000 }, () => {
    const r = verify(copy);
    expect(r.output).toMatch(/verify-preserved: OK, \d+ files match MANIFEST\.sha256/);
    expect(r.status).toBe(0);
  });

  it('fails when one byte of one preserved file is flipped', () => {
    const flipped = Buffer.from(original);
    flipped[0] = flipped[0]! ^ 0x01;
    writeFileSync(victim, flipped);
    try {
      const r = verify(copy);
      expect(r.status).toBe(1);
      expect(r.output).toContain('MODIFIED     round2/out_a.txt');
      expect(r.output).toContain('1 problem(s)');
    } finally {
      writeFileSync(victim, original);
    }
    expect(verify(copy).status).toBe(0);
  });

  it('fails when a line ending is converted, which is the change Git would make on Windows', () => {
    const converted = Buffer.from(original.toString('latin1').replace(/\n/g, '\r\n'), 'latin1');
    expect(converted.length).toBeGreaterThan(original.length);
    writeFileSync(victim, converted);
    try {
      const r = verify(copy);
      expect(r.status).toBe(1);
      expect(r.output).toContain('MODIFIED     round2/out_a.txt');
    } finally {
      writeFileSync(victim, original);
    }
  });

  it('fails when a preserved file is missing', () => {
    rmSync(victim);
    try {
      const r = verify(copy);
      expect(r.status).toBe(1);
      expect(r.output).toContain('MISSING      round2/out_a.txt');
    } finally {
      writeFileSync(victim, original);
    }
  });

  it('fails when a file that is not in the manifest appears', () => {
    const extra = path.join(copy, 'round3', 'out', 'regenerated.txt');
    writeFileSync(extra, 'not part of the bundle\n');
    try {
      const r = verify(copy);
      expect(r.status).toBe(1);
      expect(r.output).toContain('UNLISTED     round3/out/regenerated.txt');
    } finally {
      rmSync(extra);
    }
  });

  it('refuses to regenerate an existing manifest', () => {
    const before = readFileSync(path.join(copy, 'MANIFEST.sha256'));
    const r = verify('--init', copy);
    expect(r.status).toBe(2);
    expect(r.output).toContain('already exists');
    expect(readFileSync(path.join(copy, 'MANIFEST.sha256')).equals(before)).toBe(true);
  });
});
