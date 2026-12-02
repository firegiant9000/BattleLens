import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Seed } from './types.js';

export interface ResultManifestInput {
  /** The repository root: where `.git` and the root `node_modules` are. */
  readonly repoRoot: string;
  /** The command that produced the result, as an argument list. */
  readonly command: readonly string[];
  /** Every seed the run used, by name. */
  readonly seeds: Readonly<Record<string, Seed | readonly Seed[]>>;
  /** Names of the packages whose installed versions are recorded. */
  readonly packages: readonly string[];
}

/** Where a result came from: enough to run the same thing again and to explain a difference. */
export interface ResultManifest {
  createdAt: string;
  command: string[];
  seeds: Record<string, Seed | Seed[]>;
  git: { commit: string; dirty: boolean };
  os: { platform: string; release: string; arch: string };
  cpu: { model: string; logicalCores: number };
  node: string;
  packages: Record<string, string>;
}

function git(repoRoot: string, args: readonly string[]): string {
  // These variables (set inside git hooks, for example) would point git at another repository or
  // index. Names are compared in upper case because Windows environment names are case-insensitive.
  const redirecting = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !redirecting.has(name.toUpperCase())));
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false, env });
  if (result.error) {
    throw new Error(`git ${args.join(' ')} could not be started in ${repoRoot}`, { cause: result.error });
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${repoRoot} (exit ${result.status}): ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function installedVersion(repoRoot: string, name: string): string {
  const file = path.join(repoRoot, 'node_modules', ...name.split('/'), 'package.json');
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (cause) {
    throw new Error(`package ${name} is not installed: cannot read ${file}`, { cause });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new Error(`package ${name}: ${file} cannot be parsed`, { cause });
  }
  const version = (parsed as { version?: unknown } | null)?.version;
  if (typeof version !== 'string' || version === '') {
    throw new Error(`package ${name} has no version in ${file}`);
  }
  return version;
}

function canonicalPath(directory: string): string {
  const real = realpathSync.native(path.resolve(directory));
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * Git answers from whatever repository encloses the directory it is run in. Unless that repository's
 * top level is `repoRoot` itself, the commit would describe some other tree, so it is an error.
 */
function assertTopLevel(repoRoot: string): void {
  const topLevel = git(repoRoot, ['rev-parse', '--show-toplevel']).trim();
  if (canonicalPath(topLevel) !== canonicalPath(repoRoot)) {
    throw new Error(`${repoRoot} is not the top level of a git repository (git reports ${topLevel})`);
  }
}

function copySeeds(seeds: ResultManifestInput['seeds']): ResultManifest['seeds'] {
  const copy: ResultManifest['seeds'] = {};
  for (const [name, value] of Object.entries(seeds)) {
    copy[name] = JSON.parse(JSON.stringify(value)) as Seed | Seed[];
  }
  return copy;
}

/**
 * Builds the manifest that is stored beside a result. Anything it cannot find out (no git repository,
 * a package that is not installed, no processor information) is an error; nothing is filled in with a
 * placeholder.
 */
export function buildResultManifest(input: ResultManifestInput): ResultManifest {
  const packages: Record<string, string> = {};
  for (const name of input.packages) {
    packages[name] = installedVersion(input.repoRoot, name);
  }

  assertTopLevel(input.repoRoot);
  const commit = git(input.repoRoot, ['rev-parse', 'HEAD']).trim();
  const dirty = git(input.repoRoot, ['status', '--porcelain']).trim() !== '';

  const processors = os.cpus();
  const model = processors[0]?.model;
  if (model === undefined || model === '') {
    throw new Error('the operating system reported no processor information');
  }

  return {
    createdAt: new Date().toISOString(),
    command: [...input.command],
    seeds: copySeeds(input.seeds),
    git: { commit, dirty },
    os: { platform: os.platform(), release: os.release(), arch: os.arch() },
    cpu: { model, logicalCores: processors.length },
    node: process.version,
    packages,
  };
}
