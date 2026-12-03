import { createHash } from 'node:crypto';
import type {
  Action,
  FormatId,
  JsonObject,
  MoveModifier,
  ResultManifest,
  Seed,
  SideId,
} from '@battlelens/core';

export type GameLabel = 'player' | 'oracle';

export type CompromiseReason =
  | 'agent-unlisted-action'
  | 'choice-refused'
  | 'calculator-error'
  | 'agent-error'
  | 'simulator-error'
  | 'stream-rewritten';

export type TeamSource =
  | { readonly kind: 'generated'; readonly seed: Seed }
  | { readonly kind: 'fixture'; readonly id: string };

export interface RecordTeam {
  readonly packed: string;
  readonly source: TeamSource;
}

export interface RecordAgent {
  readonly kind: 'player' | 'oracle';
  readonly id: string;
  readonly version: string;
  readonly settings: JsonObject;
  readonly datasets: readonly string[];
  readonly seed: number;
}

export type GameEvent =
  | { readonly side: SideId; readonly choice: string; readonly outcome: 'accepted' }
  | { readonly side: SideId; readonly choice: string; readonly outcome: 'refused'; readonly reason: string }
  | { readonly side: SideId; readonly choice: string; readonly outcome: 'failed'; readonly message: string };

export interface Compromise {
  readonly reason: CompromiseReason;
  readonly side: SideId | null;
  readonly message: string;
  /** An AdapterError's `reason`; for an unlisted action, the JSON text of what the agent returned; else null. */
  readonly detail: string | null;
}

export interface Provenance {
  readonly commit: string;
  readonly dirty: boolean;
  readonly node: string;
  readonly os: { readonly platform: string; readonly release: string; readonly arch: string };
  readonly packages: Readonly<Record<string, string>>;
}

export interface GameRecord {
  readonly schema: 1;
  readonly label: GameLabel;
  readonly format: FormatId;
  readonly seed: Seed;
  readonly teams: Readonly<Record<SideId, RecordTeam>>;
  readonly agents: Readonly<Record<SideId, RecordAgent>>;
  readonly pair: { readonly index: number; readonly game: 0 | 1 } | null;
  readonly events: readonly GameEvent[];
  readonly result: { readonly ended: boolean; readonly winner: SideId | 'tie' | null; readonly turns: number };
  readonly logHash: string;
  readonly compromised: Compromise | null;
  readonly provenance: Provenance;
}

/** Where a game ran: git, node, os and the package versions. Nothing else, so no timestamp. */
export function provenanceOf(manifest: ResultManifest): Provenance {
  return {
    commit: manifest.git.commit,
    dirty: manifest.git.dirty,
    node: manifest.node,
    os: { platform: manifest.os.platform, release: manifest.os.release, arch: manifest.os.arch },
    packages: { ...manifest.packages },
  };
}

/** SHA-256 hex of the log's lines, without the simulator's wall-clock `|t:|` lines, joined by a newline. */
export function logHashOf(log: readonly string[]): string {
  const text = log.filter((line) => !line.startsWith('|t:|')).join('\n');
  return createHash('sha256').update(text).digest('hex');
}

const MODIFIERS: readonly string[] = ['mega', 'zmove', 'ultra', 'terastallize'] satisfies MoveModifier[];

/** The slot in `text`: digits only, from 1. */
function slotOf(text: string | undefined, choice: string): number {
  if (text === undefined || !/^[1-9][0-9]*$/.test(text)) {
    throw new TypeError(`not a choice (bad slot): ${JSON.stringify(choice)}`);
  }
  const slot = Number(text);
  if (!Number.isSafeInteger(slot)) {
    throw new TypeError(`not a choice (slot too large): ${JSON.stringify(choice)}`);
  }
  return slot;
}

/** The inverse of `actionToChoice`. Anything `actionToChoice` cannot have written is a TypeError. */
export function choiceToAction(choice: string): Action {
  if (choice === 'default') return { kind: 'default' };
  const parts = choice.split(' ');
  if (parts[0] === 'switch' && parts.length === 2) return { kind: 'switch', slot: slotOf(parts[1], choice) };
  if (parts[0] === 'move' && (parts.length === 2 || parts.length === 3)) {
    const slot = slotOf(parts[1], choice);
    if (parts.length === 2) return { kind: 'move', slot };
    const modifier = parts[2];
    if (modifier === undefined || !MODIFIERS.includes(modifier)) {
      throw new TypeError(`not a choice (bad modifier): ${JSON.stringify(choice)}`);
    }
    return { kind: 'move', slot, modifier: modifier as MoveModifier };
  }
  throw new TypeError(`not a choice: ${JSON.stringify(choice)}`);
}

/** Two actions are the same when kind, slot and modifier are; `possiblyIllegal` is not compared. */
export function sameAction(a: Action, b: Action): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'default' || b.kind === 'default') return true;
  if (a.slot !== b.slot) return false;
  const modifierA = a.kind === 'move' ? a.modifier : undefined;
  const modifierB = b.kind === 'move' && b.kind === a.kind ? b.modifier : undefined;
  return modifierA === modifierB;
}
