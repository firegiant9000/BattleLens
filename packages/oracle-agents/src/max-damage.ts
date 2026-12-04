import type { Action, LegalAction, SideId } from '@battlelens/core';
import { damageRolls } from '@battlelens/calc-adapter';
import type { DamageRolls } from '@battlelens/calc-adapter';
import { moveInfo } from '@battlelens/sim-adapter';
import type { OracleAgent, OracleObservation } from '@battlelens/arena';

type MoveAction = Extract<LegalAction, { kind: 'move' }>;

const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

/**
 * Tie and rounding rule: the score of a move is the exact mean of its damage rolls (a multi-hit move: the
 * sum of the means of its hits), with no rounding. The highest score wins; on equal scores the lowest slot.
 */
function score(rolls: DamageRolls): number {
  return rolls.kind === 'single' ? mean(rolls.rolls) : rolls.hits.reduce((sum, hit) => sum + mean(hit), 0);
}

/** The action as the simulator takes it: kind and slot, with the modifier only when there is one. */
function plain(action: LegalAction): Action {
  if (action.kind === 'default') return { kind: 'default' };
  if (action.kind === 'switch') return { kind: 'switch', slot: action.slot };
  return action.modifier === undefined
    ? { kind: 'move', slot: action.slot }
    : { kind: 'move', slot: action.slot, modifier: action.modifier };
}

/**
 * The id of the move in a slot. A slot indexes the request's `active[0].moves`, not the truth's move list:
 * on a locked request (Outrage, a recharge turn, Struggle) the request lists one move at slot 1 while the
 * truth's first move is the Pokemon's first real move.
 */
function requestMoveId(observation: OracleObservation, slot: number): string {
  const request = JSON.parse(observation.request) as { active?: { moves?: { id?: unknown }[] }[] };
  const id = request.active?.[0]?.moves?.[slot - 1]?.id;
  if (typeof id !== 'string') throw new Error(`oracle-max-damage (${observation.side}): the request lists no move in slot ${slot}`);
  return id;
}

function choose(observation: OracleObservation): Action {
  const { legalActions, truth, side, format } = observation;
  const first = legalActions[0];
  if (first === undefined) throw new Error('oracle-max-damage was offered no legal actions');
  const moves = legalActions.filter((a): a is MoveAction => a.kind === 'move' && a.modifier === undefined);
  const firstMove = moves[0];
  if (firstMove === undefined) return plain(first);

  // One plain move listed (a locked or recharge request, or a single move): the choice cannot depend on a query.
  if (moves.length === 1) return plain(firstMove);

  const other: SideId = side === 'p1' ? 'p2' : 'p1';
  const attacker = truth.sides[side].active;
  const defender = truth.sides[other].active;
  if (attacker === null || defender === null) throw new Error('oracle-max-damage was asked for a move with no active Pokemon');

  let best: MoveAction | undefined;
  let bestScore = -Infinity;
  for (const action of moves) {
    const id = requestMoveId(observation, action.slot);
    const info = moveInfo(format, id);
    if (info.category === 'Status') continue;
    const rolls = damageRolls({
      attacker: { active: attacker, conditions: truth.sides[side].conditions },
      defender: { active: defender, conditions: truth.sides[other].conditions },
      field: { weather: truth.weather, terrain: truth.terrain },
      move: info.id,
    });
    const value = score(rolls);
    if (best === undefined || value > bestScore || (value === bestScore && action.slot < best.slot)) {
      best = action;
      bestScore = value;
    }
  }
  return plain(best ?? firstMove);
}

/** Generation 9 only. Plays the plain damaging move with the highest mean roll; never a gimmick. */
export const oracleMaxDamage: OracleAgent = {
  kind: 'oracle',
  info: { id: 'oracle-max-damage', version: '1', settings: {}, datasets: [] },
  start(game) {
    if (!game.format.startsWith('gen9')) {
      throw new Error(`oracle-max-damage plays Generation 9 formats only, not ${game.format}`);
    }
    return choose;
  },
};
