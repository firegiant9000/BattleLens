import { AdapterError, IllegalChoiceError, mulberry32 } from '@battlelens/core';
import type { Action, Seed, SideId } from '@battlelens/core';
import type { PlayerView } from '@battlelens/player-view';
import { choose, legalActions, rebuild, requestOf, statusOf, truthOf } from '@battlelens/sim-adapter';
import type { PositionDescription, PositionSet, SimBattle } from '@battlelens/sim-adapter';
import { describeView } from './describe.js';

/** Spec 6.8 names this parameter. Stage 2 has no option: any key is a TypeError. */
export type PayoffOptions = Readonly<Record<string, never>>;

/**
 * `looking` and `opposing` of a cell list a side's Pokémon in the simulator's current order (the active first after a switch),
 * not the view's order: match them by `name`, not by index.
 */
export interface PokemonOutcome {
  readonly name: string;
  readonly hp: number;
  readonly maxHp: number;
  /** The id of its major status; empty when it has none. */
  readonly status: string;
  readonly fainted: boolean;
  readonly active: boolean;
}

export type CellOutcome =
  /** The simulator refused the row's action; `reason` is the `reason` of its IllegalChoiceError (the simulator's own text). */
  | { readonly refused: true; readonly reason: string }
  /**
   * `ended` is false for a dead end too: the last opposing Pokémon that has appeared fainted; there is no forced switch and the
   * position is not playable. `winner` is null until the battle has ended.
   */
  | {
      readonly refused: false;
      readonly ended: boolean;
      readonly winner: SideId | 'tie' | null;
      readonly looking: readonly PokemonOutcome[];
      readonly opposing: readonly PokemonOutcome[];
    };

export interface PayoffSample {
  readonly sets: readonly PositionSet[];
  readonly columns: readonly Action[];
  /** `cells[row][column]` */
  readonly cells: readonly (readonly CellOutcome[])[];
}

export interface PayoffTable {
  readonly side: SideId;
  readonly rows: readonly Action[];
  readonly samples: readonly PayoffSample[];
}

/** The most forced-switch requests answered after a turn before the cell is given up as a position exception. */
const MAX_FORCED_STEPS = 10;

function fail(message: string, cause: unknown): never {
  // At most 20 links, so a cause chain that loops cannot hang it.
  let innermost: unknown = cause;
  for (let links = 0; innermost instanceof Error && innermost.cause instanceof Error && links < 20; links++) innermost = innermost.cause;
  const causeMessage = innermost instanceof Error ? innermost.message : String(innermost);
  throw new AdapterError('position-exception', `${message}: ${causeMessage}`, { cause });
}

/**
 * The seed of every battle rebuilt for sample `sample`: mulberry32 started from `(seed ^ imul(sample + 1, 0x9e3779b1)) >>> 0`,
 * four draws, each the draw's 32 bits shifted right by 16, so each is a 16-bit integer. The same `seed` and `sample` give the same
 * seed; a different sample gives another. Both arguments are integers from 0 to 2^32 - 1.
 */
export function sampleSeed(seed: number, sample: number): Seed {
  for (const [name, value] of [['seed', seed], ['sample', sample]] as const) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new TypeError(`${name} is an integer from 0 to 4294967295, got ${String(value)}`);
    }
  }
  const next = mulberry32((seed ^ Math.imul(sample + 1, 0x9e3779b1)) >>> 0);
  const draw = (): number => Math.floor(next() * 4294967296) >>> 16;
  return [draw(), draw(), draw(), draw()];
}

function plain(action: Action): Action {
  if (action.kind === 'default') return { kind: 'default' };
  if (action.kind === 'switch') return { kind: 'switch', slot: action.slot };
  return action.modifier === undefined ? { kind: 'move', slot: action.slot } : { kind: 'move', slot: action.slot, modifier: action.modifier };
}

function outcomesOf(battle: SimBattle, side: SideId): PokemonOutcome[] {
  const { active, team } = truthOf(battle).sides[side];
  return team.map((p) => ({
    name: p.name,
    hp: p.hp,
    maxHp: p.maxHp,
    status: p.status,
    fainted: p.fainted,
    active: active !== null && active.name === p.name,
  }));
}

/** The sides whose request is a forced switch (both, when both Pokémon fainted in one turn). */
function forcedSides(battle: SimBattle): SideId[] {
  return (['p1', 'p2'] as const).filter((side) => {
    const request = requestOf(battle, side);
    return request !== null && Array.isArray((JSON.parse(request) as { forceSwitch?: unknown }).forceSwitch);
  });
}

/**
 * Answers every forced-switch request with the side's first listed action, as every rung does (spec 6.9). A step answers every
 * side that has one (both are pending at once, and the replacements come in together); more than ten steps throw.
 */
function answerForcedSwitches(battle: SimBattle): void {
  for (let steps = 0; !statusOf(battle).ended; steps++) {
    const sides = forcedSides(battle);
    if (sides.length === 0) return;
    if (steps >= MAX_FORCED_STEPS) throw new Error(`${sides.join(' and ')} still has a forced switch after ${MAX_FORCED_STEPS} steps`);
    for (const side of sides) {
      const first = legalActions(battle, side, 'omniscient')[0];
      if (first === undefined) throw new Error(`${side} has a forced switch and no legal action`);
      choose(battle, side, first);
    }
  }
}

function cell(description: PositionDescription, row: Action, column: Action): CellOutcome {
  const looking = description.lookingSide;
  const opposing: SideId = looking === 'p1' ? 'p2' : 'p1';
  let battle: SimBattle;
  try {
    battle = rebuild(description);
  } catch (error) {
    return fail('the position could not be rebuilt', error);
  }
  try {
    choose(battle, looking, row);
  } catch (error) {
    // Only the row's refusal is an outcome; the simulator's own reason is kept as it came.
    if (error instanceof IllegalChoiceError && error.side === looking) return { refused: true, reason: error.reason };
    return fail(`the row ${JSON.stringify(row)} could not be submitted`, error);
  }
  try {
    choose(battle, opposing, column);
    answerForcedSwitches(battle);
    const { ended, winner } = statusOf(battle);
    return { refused: false, ended, winner, looking: outcomesOf(battle, looking), opposing: outcomesOf(battle, opposing) };
  } catch (error) {
    return fail(`the turn for the row ${JSON.stringify(row)} and the column ${JSON.stringify(column)} failed`, error);
  }
}

function columnsOf(description: PositionDescription): Action[] {
  const opposing: SideId = description.lookingSide === 'p1' ? 'p2' : 'p1';
  try {
    return legalActions(rebuild(description), opposing, 'omniscient')
      .filter((a) => (a.kind === 'move' && a.modifier === undefined) || a.kind === 'switch')
      .map(plain);
  } catch (error) {
    return fail('the columns could not be read from the rebuilt position', error);
  }
}

/**
 * What each action the looking side could take is worth against each plain action of the opposing side, in each sample of sets
 * for the opposing Pokémon (spec 6.8). Rows are `view.legalActions` as plain actions; the columns of a sample are the opposing
 * side's omniscient moves and switches (no modifier) in the battle rebuilt with its sets; every cell of a sample is rebuilt with
 * `sampleSeed(seed, sample)`. The result is plain data and holds no battle.
 */
export function payoffTable(view: PlayerView, samples: readonly (readonly PositionSet[])[], options: PayoffOptions, seed: number): PayoffTable {
  if (Object.keys(options).length > 0) throw new TypeError(`payoffTable has no option, got ${Object.keys(options).join(', ')}`);
  if (samples.length === 0) throw new TypeError('payoffTable needs at least one sample');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new TypeError(`seed is an integer from 0 to 4294967295, got ${String(seed)}`);
  }
  const rows = view.legalActions.map(plain);
  const table: PayoffTable = {
    side: view.side,
    rows,
    samples: samples.map((sets, s) => {
      let description: PositionDescription;
      try {
        description = describeView(view, sets, sampleSeed(seed, s));
      } catch (error) {
        return fail(`sample ${s} could not be described`, error);
      }
      const columns = columnsOf(description);
      return { sets, columns, cells: rows.map((row) => columns.map((column) => cell(description, row, column))) };
    }),
  };
  return JSON.parse(JSON.stringify(table)) as PayoffTable;
}
