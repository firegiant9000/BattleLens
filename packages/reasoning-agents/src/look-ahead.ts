import { beliefsOf, sampleSets } from '@battlelens/beliefs';
import type { Belief, PokemonSet, SetTable } from '@battlelens/beliefs';
import { mulberry32 } from '@battlelens/core';
import type { PlayerAgent } from '@battlelens/core';
import { LOOK_AHEAD_DEFAULTS, RULES, SCORES, decideRow } from '@battlelens/payoff';
import type { LookAheadSettings, PayoffTable, ScoreTable } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import { plain } from './damage-rule.js';
import { playerAgentOf, requireRandomBattle } from './explained.js';
import type { ExplainedAgent } from './explained.js';

export interface LookAheadExplanation {
  /** `'first-listed'`: not an ordinary move request. `'only-action'`: one legal action. `'table'`: the rule chose a row. */
  readonly took: 'table' | 'only-action' | 'first-listed';
  /** The next five are null unless `took` is `'table'`. */
  readonly beliefs: readonly Belief[] | null;
  readonly samples: readonly (readonly PokemonSet[])[] | null;
  readonly table: PayoffTable | null;
  readonly scores: ScoreTable | null;
  readonly row: number | null;
}

const NOTHING = { beliefs: null, samples: null, table: null, scores: null, row: null } as const;

/**
 * Draws `k` samples of the opposing sets from its beliefs, builds the payoff table of one turn per cell, and plays the
 * row the rule picks. A bad `k`, score or rule is a TypeError when the agent is made.
 */
export function lookAheadExplained(
  table: SetTable,
  settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS,
): ExplainedAgent<LookAheadExplanation> {
  const { k, score, rule } = settings;
  if (!Number.isInteger(k) || k < 1) throw new TypeError(`look-ahead: k must be a whole number of at least 1, not ${String(k)}`);
  if (!Object.hasOwn(SCORES, score)) throw new TypeError(`look-ahead: unknown score '${score}'; known: ${Object.keys(SCORES).join(', ')}`);
  if (!Object.hasOwn(RULES, rule)) throw new TypeError(`look-ahead: unknown rule '${rule}'; known: ${Object.keys(RULES).join(', ')}`);
  return {
    info: { id: 'look-ahead', version: '1', settings: { k, score, rule }, datasets: [table.id] },
    start(game) {
      requireRandomBattle(game, 'look-ahead');
      const buildView = createPlayerView(game);
      const random = mulberry32(game.seed);
      return (observation) => {
        const view = buildView(observation);
        const first = view.legalActions[0];
        if (first === undefined) throw new Error('look-ahead was offered no legal actions');
        if (view.requestKind !== 'move') return { action: plain(first), explanation: { took: 'first-listed', ...NOTHING } };
        if (view.legalActions.length === 1) return { action: plain(first), explanation: { took: 'only-action', ...NOTHING } };
        // A request asked again after a refusal is decided afresh: it builds a new table and so draws again. (The failure
        // measurement skips re-asks; the agent must not, because its list of legal actions changed.)
        const beliefs = beliefsOf(view, table);
        const samples = Array.from({ length: k }, () => sampleSets(beliefs, random));
        const decided = decideRow(view, samples, { score, rule }, Math.floor(random() * 2 ** 32));
        // The table's rows are the plain actions payoff built from view.legalActions.
        const chosen = decided.table.rows[decided.row];
        if (chosen === undefined) throw new Error(`look-ahead: the rule picked row ${decided.row} of ${decided.table.rows.length}`);
        return {
          action: chosen,
          explanation: { took: 'table', beliefs, samples, table: decided.table, scores: decided.scores, row: decided.row },
        };
      };
    },
  };
}

export function lookAhead(table: SetTable, settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS): PlayerAgent {
  return playerAgentOf(lookAheadExplained(table, settings));
}
