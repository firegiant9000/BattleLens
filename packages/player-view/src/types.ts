import type { FormatId, LegalAction, SideId } from '@battlelens/core';
import type { TrackedBattle } from '@battlelens/tracker';

export interface OwnMove {
  readonly id: string;
  readonly pp: number | null;
  readonly maxPp: number | null;
}

export interface OwnPokemon {
  readonly name: string;
  /** From the request's details. */
  readonly species: string;
  readonly level: number;
  /** `'M'`, `'F'` or `''`. */
  readonly gender: string;
  /** Exact; 0 when fainted. */
  readonly hp: number;
  /** Null when fainted: the request does not give it. */
  readonly maxHp: number | null;
  readonly fainted: boolean;
  readonly status: string;
  readonly stats: {
    readonly atk: number;
    readonly def: number;
    readonly spa: number;
    readonly spd: number;
    readonly spe: number;
  };
  /** `pp` and `maxPp` are null where the request does not give them. */
  readonly moves: readonly OwnMove[];
  /** `''` when it holds nothing. */
  readonly item: string;
  readonly ability: string;
  readonly teraType: string | null;
  readonly terastallized: string | null;
  readonly active: boolean;
}

export interface ActiveRequest {
  /** In the order of the action slots: `{ kind: 'move', slot }` is `moves[slot - 1]`. */
  readonly moves: readonly {
    readonly id: string;
    readonly pp: number | null;
    readonly maxPp: number | null;
    readonly disabled: boolean;
  }[];
  readonly trapped: boolean;
  readonly maybeTrapped: boolean;
  readonly maybeDisabled: boolean;
  readonly canTerastallize: string | null;
}

export type RequestKind = 'move' | 'switch' | 'preview' | 'wait';

export interface OwnRequest {
  readonly kind: RequestKind;
  /** The side the request is for (`side.id`). */
  readonly side: SideId;
  readonly team: readonly OwnPokemon[];
  readonly activeRequest: ActiveRequest | null;
}

/** What a player knows after an observation: its own team from its request, the opposing side as its stream has shown it. */
export interface PlayerView {
  readonly format: FormatId;
  readonly side: SideId;
  /** The tracked turn. */
  readonly turn: number;
  readonly requestKind: RequestKind;
  /** In the request's order. */
  readonly team: readonly OwnPokemon[];
  readonly activeRequest: ActiveRequest | null;
  /** As the observation lists them. */
  readonly legalActions: readonly LegalAction[];
  readonly tracked: TrackedBattle;
}
