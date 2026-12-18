import { beliefsOf, sampleSets } from '@battlelens/beliefs';
import type { Belief, PokemonSet, SetTable } from '@battlelens/beliefs';
import { moveCategory } from '@battlelens/calc-adapter';
import { mulberry32 } from '@battlelens/core';
import type { JsonObject, LegalAction, PlayerAgent } from '@battlelens/core';
import { RULES, SCORES, decideRow } from '@battlelens/payoff';
import type { LookAheadSettings, PayoffTable, ScoreTable } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import type { PlayerView } from '@battlelens/player-view';
import { plain } from './damage-rule.js';
import { playerAgentOf, requireRandomBattle } from './explained.js';
import type { Explained, ExplainedAgent } from './explained.js';

/** Which kinds of row a table may have, beyond the moves rung 2 chooses among (spec 6.5). */
export interface RowKinds {
  readonly status: boolean;
  readonly switches: boolean;
  readonly tera: boolean;
}

export const ALL_ROWS: RowKinds = { status: true, switches: true, tera: true };

/** `look-ahead`'s settings and the kinds of row kept. */
export interface VariantSettings extends LookAheadSettings {
  readonly rows: RowKinds;
}

export interface VariantExplanation {
  /**
   * `'first-listed'`: not an ordinary move request. `'only-action'`: one legal action. `'one-row'`: one row kept, played with no
   * table. `'no-row'`: none kept; the first listed move without Terastallization, or the first listed action. `'table'`: the rule
   * chose a row.
   */
  readonly took: 'table' | 'only-action' | 'first-listed' | 'one-row' | 'no-row';
  /** The next five are null unless `took` is `'table'`. */
  readonly beliefs: readonly Belief[] | null;
  readonly samples: readonly (readonly PokemonSet[])[] | null;
  readonly table: PayoffTable | null;
  readonly scores: ScoreTable | null;
  readonly row: number | null;
}

const NOTHING = { beliefs: null, samples: null, table: null, scores: null, row: null } as const;

/** A bad `k`, score or rule is a TypeError. */
export function checkSettings(id: string, settings: LookAheadSettings): void {
  const { k, score, rule } = settings;
  if (!Number.isInteger(k) || k < 1) throw new TypeError(`${id}: k must be a whole number of at least 1, not ${String(k)}`);
  if (!Object.hasOwn(SCORES, score)) throw new TypeError(`${id}: unknown score '${score}'; known: ${Object.keys(SCORES).join(', ')}`);
  if (!Object.hasOwn(RULES, rule)) throw new TypeError(`${id}: unknown rule '${rule}'; known: ${Object.keys(RULES).join(', ')}`);
}

/**
 * The rows a variant keeps, in the order the view lists them: the plain moves that are not status moves; with `status` the
 * status moves; with `tera` the Terastallizing form of each move kept; with `switches` the switches. All three kinds keep the
 * list as it is (the same array).
 */
export function keptRows(view: PlayerView, rows: RowKinds): readonly LegalAction[] {
  if (rows.status && rows.switches && rows.tera) return view.legalActions;
  return view.legalActions.filter((a) => {
    if (a.kind === 'switch') return rows.switches;
    if (a.kind !== 'move') return false;
    if (a.modifier !== undefined && !(a.modifier === 'terastallize' && rows.tera)) return false;
    if (rows.status) return true;
    const id = view.activeRequest?.moves[a.slot - 1]?.id;
    if (id === undefined) throw new Error(`the request lists no move in slot ${a.slot}`);
    return moveCategory(id) !== 'Status';
  });
}

/**
 * The deciding code of `look-ahead`: draws `k` samples of the opposing sets from its beliefs, builds the payoff table of one turn
 * per cell for the rows kept, and plays the row the rule picks. With one row kept it plays it and builds no table (nothing is
 * drawn); with none it plays the first listed move without Terastallization, or the first listed action (spec 6.5).
 */
export function decideVariant(
  id: string,
  view: PlayerView,
  table: SetTable,
  random: () => number,
  settings: VariantSettings,
): Explained<VariantExplanation> {
  const first = view.legalActions[0];
  if (first === undefined) throw new Error(`${id} was offered no legal actions`);
  if (view.requestKind !== 'move') return { action: plain(first), explanation: { took: 'first-listed', ...NOTHING } };
  if (view.legalActions.length === 1) return { action: plain(first), explanation: { took: 'only-action', ...NOTHING } };
  const rows = keptRows(view, settings.rows);
  const only = rows[0];
  if (only === undefined) {
    const move = view.legalActions.find((a) => a.kind === 'move' && a.modifier === undefined) ?? first;
    return { action: plain(move), explanation: { took: 'no-row', ...NOTHING } };
  }
  if (rows.length === 1) return { action: plain(only), explanation: { took: 'one-row', ...NOTHING } };
  // A request asked again after a refusal is decided afresh: it builds a new table and so draws again. (The failure
  // measurement skips re-asks; the agent must not, because its list of legal actions changed.)
  const beliefs = beliefsOf(view, table);
  const samples = Array.from({ length: settings.k }, () => sampleSets(beliefs, random));
  const cut = rows === view.legalActions ? view : { ...view, legalActions: rows };
  const decided = decideRow(cut, samples, { score: settings.score, rule: settings.rule }, Math.floor(random() * 2 ** 32));
  // The table's rows are the plain actions payoff built from the rows kept.
  const chosen = decided.table.rows[decided.row];
  if (chosen === undefined) throw new Error(`${id}: the rule picked row ${decided.row} of ${decided.table.rows.length}`);
  return {
    action: chosen,
    explanation: { took: 'table', beliefs, samples, table: decided.table, scores: decided.scores, row: decided.row },
  };
}

/** An agent that decides with `decideVariant`; `named` is what its `AgentInfo.settings` says. A bad setting is a TypeError. */
export function variantExplained(
  id: string,
  table: SetTable,
  settings: VariantSettings,
  named: JsonObject,
): ExplainedAgent<VariantExplanation> {
  checkSettings(id, settings);
  return {
    info: { id, version: '1', settings: named, datasets: [table.id] },
    start(game) {
      requireRandomBattle(game, id);
      const buildView = createPlayerView(game);
      const random = mulberry32(game.seed);
      return (observation) => decideVariant(id, buildView(observation), table, random, settings);
    },
  };
}

export interface VariantSpec {
  readonly id: string;
  readonly rows: RowKinds;
  readonly rule: string;
}

const rows = (status: boolean, switches: boolean, tera: boolean): RowKinds => ({ status, switches, tera });

/** The nine new ids of spec 6.5, in the order of its table (`look-ahead` itself is the tenth). */
export const VARIANTS: readonly VariantSpec[] = [
  { id: 'table-only', rows: rows(false, false, false), rule: 'half-and-half' },
  { id: 'table-status', rows: rows(true, false, false), rule: 'half-and-half' },
  { id: 'table-switch', rows: rows(false, true, false), rule: 'half-and-half' },
  { id: 'table-tera', rows: rows(false, false, true), rule: 'half-and-half' },
  { id: 'table-status-switch', rows: rows(true, true, false), rule: 'half-and-half' },
  { id: 'table-status-tera', rows: rows(true, false, true), rule: 'half-and-half' },
  { id: 'table-switch-tera', rows: rows(false, true, true), rule: 'half-and-half' },
  { id: 'table-only-mean', rows: rows(false, false, false), rule: 'mean' },
  { id: 'look-ahead-mean', rows: ALL_ROWS, rule: 'mean' },
];

/** K = 8 and the score of `look-ahead`'s defaults; only the rows and the rule differ. */
const VARIANT_K = 8;
const VARIANT_SCORE = 'hp-and-fainted';

export function variantExplainedOf(spec: VariantSpec, table: SetTable): ExplainedAgent<VariantExplanation> {
  const settings: VariantSettings = { k: VARIANT_K, score: VARIANT_SCORE, rule: spec.rule, rows: spec.rows };
  const named: JsonObject = {
    k: VARIANT_K,
    score: VARIANT_SCORE,
    rule: spec.rule,
    rows: {
      moves: true,
      status: spec.rows.status,
      switches: spec.rows.switches,
      tera: spec.rows.tera,
    },
  };
  return variantExplained(spec.id, table, settings, named);
}

/** The agent of one of the nine ids; an id that is not one is a TypeError. */
export function variantAgent(id: string, table: SetTable): PlayerAgent {
  const spec = VARIANTS.find((v) => v.id === id);
  if (spec === undefined) throw new TypeError(`unknown look-ahead variant '${id}'; known: ${VARIANTS.map((v) => v.id).join(', ')}`);
  return playerAgentOf(variantExplainedOf(spec, table));
}
