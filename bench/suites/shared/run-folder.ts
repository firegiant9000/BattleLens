import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

/*
 * The folders of a Stage 3 run (spec 6.4). One folder per label ('oracle', 'player') holds a manifest, one file per
 * match and, when the run is complete, a summary computed from those files. A match's file goes in the folder of the
 * label the list gives it, so nothing an oracle match holds reaches player/ and the reverse. The module plays nothing:
 * the function that plays a match is a parameter.
 *
 * Times: the manifest holds the start time and the resume times; no other file holds one.
 */

export type RunLabel = 'player' | 'oracle';

export interface RunMatch {
  /** Names the match's file, `<id>.json`; letters, digits, dot, dash and underscore only. */
  readonly id: string;
  readonly label: RunLabel;
  readonly pairs: number;
}

export interface RunSpec {
  readonly salt: string;
  readonly seedRange: string;
  readonly matches: readonly RunMatch[];
  /** Every agent's settings and the set table's id, as JSON-able data. */
  readonly settings: unknown;
}

/** The provenance a record would carry now. */
export interface RunEnv {
  readonly commit: string;
  readonly clean: boolean;
  readonly node: string;
  readonly system: string;
  readonly packages: Readonly<Record<string, string>>;
}

export interface RunOptions {
  readonly resultsRoot: string;
  /** The run's folder name under each label folder. */
  readonly name: string;
  readonly spec: RunSpec;
  readonly env: RunEnv;
  /** The only source of times; they go to the manifest and nowhere else. */
  readonly now: () => string;
  /** Plays one match and returns the text of its file. */
  readonly playMatch: (match: RunMatch) => string | Promise<string>;
  /** Text of a label's summary from that label's match files, in list order. */
  readonly summarise?: (files: readonly { readonly match: RunMatch; readonly text: string }[]) => string;
  /**
   * Whether an existing match file is whole; one that is not is removed and replayed. Callers whose files are
   * records pass a check on parseRecordLine for every line; the default is non-empty and ending in a newline.
   */
  readonly isWholeFile?: (text: string, match: RunMatch) => boolean;
  /** Tests replace it to stop a write. */
  readonly renameFile?: (from: string, to: string) => void;
}

export type RefusalReason =
  | 'commit'
  | 'salt'
  | 'seed-range'
  | 'list'
  | 'pairs'
  | 'settings'
  | 'node'
  | 'packages'
  | 'system'
  | 'tree-not-clean'
  | 'finished'
  | 'missing'
  | 'corrupt'
  | 'exists';

export class RunRefusal extends Error {
  constructor(
    readonly reason: RefusalReason,
    message: string,
  ) {
    super(message);
    this.name = 'RunRefusal';
  }
}

export type RunFolders = Partial<Record<RunLabel, string>>;

interface Manifest {
  readonly salt: string;
  readonly seedRange: string;
  readonly matches: readonly RunMatch[];
  readonly settings: unknown;
  readonly provenance: {
    readonly commit: string;
    readonly node: string;
    readonly system: string;
    readonly packages: Readonly<Record<string, string>>;
  };
  readonly startedAt: string;
  readonly resumedAt: readonly string[];
}

const LABELS: readonly RunLabel[] = ['player', 'oracle'];
const SAFE_ID = /^[A-Za-z0-9._-]+$/;
const RESERVED = new Set(['manifest', 'summary']);
// Windows opens these names (with or without an extension) as devices, not files.
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const pretty = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function labelsOf(spec: RunSpec): RunLabel[] {
  return LABELS.filter((label) => spec.matches.some((m) => m.label === label));
}

function validate(options: RunOptions): void {
  const { spec } = options;
  if (!SAFE_ID.test(options.name) || options.name === '.' || options.name === '..' || DEVICE_NAME.test(options.name)) {
    throw new RangeError(`run folder: bad run name '${options.name}'`);
  }
  const seen = new Set<string>();
  for (const m of spec.matches) {
    const key = m.id.toLowerCase();
    if (!SAFE_ID.test(m.id) || RESERVED.has(key) || DEVICE_NAME.test(m.id)) throw new RangeError(`run folder: bad match id '${m.id}'`);
    if (seen.has(key)) throw new RangeError(`run folder: match id '${m.id}' is listed twice`);
    seen.add(key);
  }
  if (spec.matches.length === 0) throw new RangeError('run folder: the list has no match');
}

/** Written under another name, then renamed; never replaces a file; a failure leaves no file and no temporary one. */
function writeWhole(folder: string, file: string, text: string, rename: (from: string, to: string) => void): void {
  const target = join(folder, file);
  if (existsSync(target)) throw new RunRefusal('exists', `refusing to overwrite ${target}`);
  const temporary = join(folder, `.${file}.tmp`);
  try {
    writeSynced(temporary, text);
    rename(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** Writes the text and flushes it to disk before the file is closed, so a rename never publishes unwritten bytes. */
function writeSynced(path: string, text: string): void {
  const fd = openSync(path, 'w');
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Default test of a match file: not empty and ends at a line end, as every file the runs write does. */
const wholeText = (text: string): boolean => text.length > 0 && text.endsWith('\n');

/** Replaces the manifest: whole or unchanged, by write and rename. */
function replaceManifest(folder: string, manifest: Manifest, rename: (from: string, to: string) => void): void {
  const target = join(folder, 'manifest.json');
  const temporary = join(folder, '.manifest.json.tmp');
  try {
    writeSynced(temporary, pretty(manifest));
    rename(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function folderOf(options: RunOptions, label: RunLabel): string {
  return join(options.resultsRoot, label, options.name);
}

function manifestOf(options: RunOptions, startedAt: string, resumedAt: readonly string[]): Manifest {
  const { spec, env } = options;
  return {
    salt: spec.salt,
    seedRange: spec.seedRange,
    matches: spec.matches,
    settings: spec.settings,
    provenance: { commit: env.commit, node: env.node, system: env.system, packages: env.packages },
    startedAt,
    resumedAt,
  };
}

/** Plays every match that has no file, then writes each label's summary from the files. */
async function playAndSummarise(options: RunOptions): Promise<RunFolders> {
  const rename = options.renameFile ?? renameSync;
  const folders: RunFolders = {};
  for (const label of labelsOf(options.spec)) folders[label] = folderOf(options, label);
  for (const match of options.spec.matches) {
    const folder = folders[match.label] as string;
    const file = join(folder, `${match.id}.json`);
    if (existsSync(file)) {
      // A file a crash left empty or cut short counts as missing: it is removed and the match is played again.
      if ((options.isWholeFile ?? wholeText)(readFileSync(file, 'utf8'), match)) continue;
      rmSync(file);
    }
    const text = await options.playMatch(match);
    writeWhole(folder, `${match.id}.json`, text, rename);
  }
  for (const label of labelsOf(options.spec)) {
    const folder = folders[label] as string;
    // A crash between two labels' summaries leaves one of them: the files are whole, so it is kept.
    if (existsSync(join(folder, 'summary.json'))) continue;
    const files = options.spec.matches
      .filter((m) => m.label === label)
      .map((match) => ({ match, text: readFileSync(join(folder, `${match.id}.json`), 'utf8') }));
    const summary =
      options.summarise?.(files) ??
      pretty({
        matches: files.map(({ match, text }) => ({ id: match.id, pairs: match.pairs, bytes: Buffer.byteLength(text) })),
      });
    writeWhole(folder, 'summary.json', summary, rename);
  }
  return folders;
}

/** Makes the folders and manifests of a new run and plays it. Refuses when a folder of the name exists. */
export async function startRun(options: RunOptions): Promise<RunFolders> {
  validate(options);
  const labels = labelsOf(options.spec);
  for (const label of labels) {
    const path = folderOf(options, label);
    if (existsSync(path)) throw new RunRefusal('exists', `refusing to write into ${path}: it already exists`);
  }
  const rename = options.renameFile ?? renameSync;
  const manifest = manifestOf(options, options.now(), []);
  for (const label of labels) {
    mkdirSync(join(options.resultsRoot, label), { recursive: true });
    try {
      mkdirSync(folderOf(options, label));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new RunRefusal('exists', `refusing to write into ${folderOf(options, label)}: it already exists`);
      }
      throw error;
    }
    replaceManifest(folderOf(options, label), manifest, rename);
  }
  return playAndSummarise(options);
}

function refuse(reason: RefusalReason, what: string): never {
  throw new RunRefusal(reason, `refusing to resume: ${what} is not that of the manifest`);
}

function isRunMatch(value: unknown): value is RunMatch {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Partial<Record<keyof RunMatch, unknown>>;
  return (
    typeof m.id === 'string' &&
    (m.label === 'player' || m.label === 'oracle') &&
    typeof m.pairs === 'number' &&
    Number.isInteger(m.pairs)
  );
}

function readManifest(path: string): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new RunRefusal('corrupt', `refusing to resume: ${path} is not readable JSON (${(error as Error).message})`);
  }
  const m = value as Partial<Manifest> | null;
  const ok =
    typeof m === 'object' &&
    m !== null &&
    typeof m.salt === 'string' &&
    typeof m.seedRange === 'string' &&
    Array.isArray(m.matches) &&
    m.matches.every(isRunMatch) &&
    typeof m.provenance === 'object' &&
    m.provenance !== null &&
    typeof m.startedAt === 'string' &&
    Array.isArray(m.resumedAt);
  if (!ok) throw new RunRefusal('corrupt', `refusing to resume: ${path} is not a manifest of this module`);
  return value as Manifest;
}

function check(manifest: Manifest, options: RunOptions): void {
  const { env } = options;
  // The manifest was through JSON; the spec is put through it too, so undefined-valued keys do not differ.
  const spec = JSON.parse(JSON.stringify(options.spec)) as RunSpec;
  if (manifest.salt !== spec.salt) refuse('salt', 'the salt');
  if (manifest.seedRange !== spec.seedRange) refuse('seed-range', 'the seed range');
  const shape = (matches: readonly RunMatch[]) => matches.map((m) => [m.id, m.label]);
  if (!isDeepStrictEqual(shape(manifest.matches), shape(spec.matches))) refuse('list', 'the list');
  if (!isDeepStrictEqual(manifest.matches, spec.matches)) refuse('pairs', 'the number of pairs');
  if (!isDeepStrictEqual(manifest.settings, spec.settings)) refuse('settings', 'a setting');
  if (!env.clean) throw new RunRefusal('tree-not-clean', 'refusing to resume: the tree is not clean');
  const p = manifest.provenance;
  if (p.commit !== env.commit) refuse('commit', 'the commit');
  if (p.node !== env.node) refuse('node', 'the version of Node');
  if (p.system !== env.system) refuse('system', 'the system');
  if (!isDeepStrictEqual(p.packages, env.packages)) refuse('packages', 'a version of a package');
}

/** Goes on with a run that has no summary; refuses unless everything the manifest holds is as it is now. */
export async function resumeRun(options: RunOptions): Promise<RunFolders> {
  validate(options);
  const labels = labelsOf(options.spec);
  const manifests = new Map<RunLabel, Manifest>();
  for (const label of labels) {
    const folder = folderOf(options, label);
    const path = join(folder, 'manifest.json');
    if (!existsSync(path)) throw new RunRefusal('missing', `refusing to resume: ${path} does not exist`);
    manifests.set(label, readManifest(path));
  }
  // Finished only when every label has its summary; a crash between two summaries leaves a run that can go on.
  if (labels.every((label) => existsSync(join(folderOf(options, label), 'summary.json')))) {
    throw new RunRefusal('finished', `refusing to resume: ${folderOf(options, labels[0] as RunLabel)} has its summary`);
  }
  for (const manifest of manifests.values()) check(manifest, options);
  const rename = options.renameFile ?? renameSync;
  const at = options.now();
  for (const [label, manifest] of manifests) {
    replaceManifest(folderOf(options, label), { ...manifest, resumedAt: [...manifest.resumedAt, at] }, rename);
  }
  return playAndSummarise(options);
}
