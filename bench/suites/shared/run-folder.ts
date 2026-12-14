export type RunLabel = 'player' | 'oracle';

export interface RunMatch {
  readonly id: string;
  readonly label: RunLabel;
  readonly pairs: number;
}

export interface RunSpec {
  readonly salt: string;
  readonly seedRange: string;
  readonly matches: readonly RunMatch[];
  readonly settings: unknown;
}

export interface RunEnv {
  readonly commit: string;
  readonly clean: boolean;
  readonly node: string;
  readonly system: string;
  readonly packages: Readonly<Record<string, string>>;
}

export interface RunOptions {
  readonly resultsRoot: string;
  readonly name: string;
  readonly spec: RunSpec;
  readonly env: RunEnv;
  readonly now: () => string;
  readonly playMatch: (match: RunMatch) => string | Promise<string>;
  readonly summarise?: (files: readonly { readonly match: RunMatch; readonly text: string }[]) => string;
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
  | 'exists';

export class RunRefusal extends Error {
  constructor(
    readonly reason: RefusalReason,
    message: string,
  ) {
    super(message);
  }
}

export function startRun(_options: RunOptions): Promise<Partial<Record<RunLabel, string>>> {
  return Promise.reject(new Error('not implemented'));
}

export function resumeRun(_options: RunOptions): Promise<Partial<Record<RunLabel, string>>> {
  return Promise.reject(new Error('not implemented'));
}
