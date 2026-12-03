import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

const NAME_PATTERN = /^\d{8}T\d{6}Z-[a-z0-9-]+$/;

/** '<UTC timestamp>-<suite>', e.g. '20261202T201500Z-throughput': UTC, to the second, no characters Windows refuses in a file name. */
export function resultFolderName(at: Date, suite: string): string {
  const stamp = at.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
  return `${stamp}-${suite}`;
}

/** Creates <resultsRoot>/<name> and returns its absolute path. Refuses, by throwing, when anything already exists at that path. */
export function createResultFolder(resultsRoot: string, name: string): string {
  if (!NAME_PATTERN.test(name)) {
    throw new TypeError(`a result folder name looks like 20261202T201500Z-throughput, got '${name}'`);
  }
  const folder = join(resolve(resultsRoot), name);
  mkdirSync(resolve(resultsRoot), { recursive: true });
  try {
    // Not recursive, so an existing folder or file of that name makes this throw instead of being reused.
    mkdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(`refusing to write into ${folder}: it already exists`, { cause: error });
  }
  return folder;
}

/** Writes one file into a result folder; never replaces an existing file. */
export function writeResultFile(folder: string, fileName: string, text: string): void {
  // The allowlist keeps out ':' (an NTFS alternate data stream), separators and trailing dots or spaces;
  // the device names are refused because Windows treats them as devices with or without an extension.
  const device = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(fileName);
  if (!/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9_-])?$/i.test(fileName) || fileName.includes('..') || device) {
    throw new TypeError(`a result file name is a plain file name, got '${fileName}'`);
  }
  writeFileSync(join(folder, fileName), text, { flag: 'wx' });
}
