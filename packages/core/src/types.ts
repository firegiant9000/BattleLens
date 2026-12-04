declare const formatIdBrand: unique symbol;

/** A simulator format id such as `gen9randombattle`: lowercase letters and digits only. */
export type FormatId = string & { readonly [formatIdBrand]: true };

/**
 * Checks that `text` already is a format id. A display name such as `[Gen 9] OU` is rejected, not
 * converted, so a wrong name cannot quietly become some other format.
 */
export function toFormatId(text: string): FormatId {
  if (!/^[a-z0-9]+$/.test(text)) {
    throw new TypeError(`not a format id (lowercase letters and digits only): ${JSON.stringify(text)}`);
  }
  return text as FormatId;
}

export type SideId = 'p1' | 'p2';

export const SIDE_IDS: readonly SideId[] = ['p1', 'p2'];

export function opponentOf(side: SideId): SideId {
  return side === 'p1' ? 'p2' : 'p1';
}

/**
 * How much the caller of a function may know. `omniscient` is ground truth, for tests and benchmarks.
 * `player` is only what one side has been told, for example in its request.
 */
export type View = 'omniscient' | 'player';

export const VIEWS: readonly View[] = ['omniscient', 'player'];

/** The simulator's four-number seed. Each number is a 16-bit unsigned integer. */
export type Seed = readonly [number, number, number, number];

export function toSeed(values: readonly number[]): Seed {
  // Array.from turns the empty slots of a sparse array into undefined, so they are checked too.
  const numbers = Array.from(values);
  if (numbers.length !== 4 || !numbers.every((v) => Number.isInteger(v) && v >= 0 && v <= 0xffff)) {
    throw new TypeError(`a seed is four integers from 0 to 65535, got ${JSON.stringify(numbers)}`);
  }
  const [a, b, c, d] = numbers as [number, number, number, number];
  return [a, b, c, d];
}

/** What a move can be combined with: Mega Evolution, a Z-Move, Ultra Burst (Generation 7, added in Stage 1) or Terastallization. */
export type MoveModifier = 'mega' | 'zmove' | 'ultra' | 'terastallize';

/**
 * One side's decision. Slots are numbered from 1, as in the simulator's choice syntax. `default` asks
 * the simulator for its default choice and is used at team preview.
 */
export type Action =
  | { readonly kind: 'move'; readonly slot: number; readonly modifier?: MoveModifier }
  | { readonly kind: 'switch'; readonly slot: number }
  | { readonly kind: 'default' };

/**
 * An action the side may choose. `possiblyIllegal` appears only with `view: 'player'`: on switches
 * when the request says `maybeTrapped`, and on moves (Z-Moves excepted) when it says `maybeDisabled`.
 * The player cannot know whether the simulator will accept them.
 */
export type LegalAction = Action & { readonly possiblyIllegal?: true };

/** Writes an action in the simulator's choice syntax, for example `move 2 mega` or `switch 3`. */
export function actionToChoice(action: Action): string {
  if (action.kind === 'default') return 'default';
  if (!Number.isInteger(action.slot) || action.slot < 1) {
    throw new TypeError(`a ${action.kind} slot is an integer from 1, got ${action.slot}`);
  }
  if (action.kind === 'switch') return `switch ${action.slot}`;
  return action.modifier ? `move ${action.slot} ${action.modifier}` : `move ${action.slot}`;
}
