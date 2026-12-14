import type { SetTable } from '@battlelens/beliefs';
import type { PlayerAgent } from '@battlelens/core';
import { LOOK_AHEAD_DEFAULTS } from '@battlelens/payoff';
import type { LookAheadSettings } from '@battlelens/payoff';
import { playerAgentOf } from './explained.js';
import type { ExplainedAgent } from './explained.js';
import { ALL_ROWS, variantExplained } from './variants.js';
import type { VariantExplanation } from './variants.js';

/** `'one-row'` and `'no-row'` cannot happen here: `look-ahead` keeps every row. */
export type LookAheadExplanation = VariantExplanation;

/**
 * Draws `k` samples of the opposing sets from its beliefs, builds the payoff table of one turn per cell, and plays the row the
 * rule picks. A bad `k`, score or rule is a TypeError when the agent is made. It is the shared deciding function
 * (`variants.ts`) with every kind of row.
 */
export function lookAheadExplained(
  table: SetTable,
  settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS,
): ExplainedAgent<LookAheadExplanation> {
  const { k, score, rule } = settings;
  return variantExplained('look-ahead', table, { k, score, rule, rows: ALL_ROWS }, { k, score, rule });
}

export function lookAhead(table: SetTable, settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS): PlayerAgent {
  return playerAgentOf(lookAheadExplained(table, settings));
}
