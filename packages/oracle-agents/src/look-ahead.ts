import { mulberry32 } from '@battlelens/core';
import type { Action, AgentInfo, GameStart, LegalAction, SideId } from '@battlelens/core';
import type { OracleAgent, OracleObservation } from '@battlelens/arena';
import { LOOK_AHEAD_DEFAULTS, RULES, SCORES, decideRow } from '@battlelens/payoff';
import type { LookAheadSettings, PayoffTable, ScoreTable } from '@battlelens/payoff';
import { createPlayerView } from '@battlelens/player-view';
import type { PositionSet } from '@battlelens/sim-adapter';

export interface OracleLookAheadExplanation {
  /** `'first-listed'`: not an ordinary move request. `'only-action'`: one legal action. `'table'`: the rule chose a row. */
  readonly took: 'table' | 'only-action' | 'first-listed';
  /** The next four are null unless `took` is `'table'`. The true created sets of the opposing Pokémon that have appeared, in the view's order. */
  readonly trueSets: readonly PositionSet[] | null;
  readonly table: PayoffTable | null;
  readonly scores: ScoreTable | null;
  readonly row: number | null;
}

export interface ExplainedOracleAgent<E> {
  readonly info: AgentInfo;
  start(game: GameStart): (observation: OracleObservation) => { readonly action: Action; readonly explanation: E };
}

const NOTHING = { trueSets: null, table: null, scores: null, row: null } as const;

/** The action as the simulator takes it: kind and slot, with the modifier only when there is one. */
function plain(action: LegalAction): Action {
  if (action.kind === 'default') return { kind: 'default' };
  if (action.kind === 'switch') return { kind: 'switch', slot: action.slot };
  return action.modifier === undefined
    ? { kind: 'move', slot: action.slot }
    : { kind: 'move', slot: action.slot, modifier: action.modifier };
}

/**
 * The same as look-ahead in every step but one: its samples are `k` copies of the true created sets of the opposing
 * Pokémon that have appeared. Truth is read for nothing else. A bad `k`, score or rule is a TypeError when the agent is made.
 */
export function oracleLookAheadExplained(
  settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS,
): ExplainedOracleAgent<OracleLookAheadExplanation> {
  const { k, score, rule } = settings;
  if (!Number.isInteger(k) || k < 1) throw new TypeError(`oracle-look-ahead: k must be a whole number of at least 1, not ${String(k)}`);
  if (!Object.hasOwn(SCORES, score)) throw new TypeError(`oracle-look-ahead: unknown score '${score}'; known: ${Object.keys(SCORES).join(', ')}`);
  if (!Object.hasOwn(RULES, rule)) throw new TypeError(`oracle-look-ahead: unknown rule '${rule}'; known: ${Object.keys(RULES).join(', ')}`);
  return {
    info: { id: 'oracle-look-ahead', version: '1', settings: { k, score, rule }, datasets: [] },
    start(game) {
      if (game.format !== 'gen9randombattle') {
        throw new Error(`oracle-look-ahead plays gen9randombattle only, not ${game.format}`);
      }
      const buildView = createPlayerView(game);
      const random = mulberry32(game.seed);
      return (observation) => {
        const { format, side, request, legalActions, newLines, truth } = observation;
        // An oracle's legal actions are listed omnisciently: it is never refused.
        const view = buildView({ format, side, request, legalActions, newLines, refused: null });
        const first = view.legalActions[0];
        if (first === undefined) throw new Error('oracle-look-ahead was offered no legal actions');
        if (view.requestKind !== 'move') return { action: plain(first), explanation: { took: 'first-listed', ...NOTHING } };
        if (view.legalActions.length === 1) return { action: plain(first), explanation: { took: 'only-action', ...NOTHING } };
        const other: SideId = side === 'p1' ? 'p2' : 'p1';
        // Known gap: under an Illusion the tracked name can be the disguise's, and the lookup then finds the namesake's set.
        const trueSets: PositionSet[] = view.tracked.sides[other].team.map((tracked) => {
          const found = truth.sides[other].team.find((p) => p.name === tracked.name);
          if (found === undefined) throw new Error(`oracle-look-ahead: the truth has no Pokemon named ${tracked.name} on ${other}`);
          return found.created;
        });
        const samples = Array.from({ length: k }, () => trueSets);
        // No beliefs and no sampleSets draws: the only draw of a table decision is the seed.
        const decided = decideRow(view, samples, { score, rule }, Math.floor(random() * 2 ** 32));
        // The table's rows are the plain actions payoff built from view.legalActions.
        const chosen = decided.table.rows[decided.row];
        if (chosen === undefined) throw new Error(`oracle-look-ahead: the rule picked row ${decided.row} of ${decided.table.rows.length}`);
        return {
          action: chosen,
          explanation: { took: 'table', trueSets, table: decided.table, scores: decided.scores, row: decided.row },
        };
      };
    },
  };
}

export function oracleLookAhead(settings: LookAheadSettings = LOOK_AHEAD_DEFAULTS): OracleAgent {
  const explained = oracleLookAheadExplained(settings);
  return {
    kind: 'oracle',
    info: explained.info,
    start(game) {
      const decide = explained.start(game);
      return (observation) => decide(observation).action;
    },
  };
}
