import type { Action, LegalAction, SideId } from '@battlelens/core';
import { damageRolls, maxHpOf, moveCategory } from '@battlelens/calc-adapter';
import type { CalcEffects, CalcPokemon, CalcStats, DamageRolls, MoveCategory } from '@battlelens/calc-adapter';
import type { PlayerView } from '@battlelens/player-view';
import type { Explained } from './explained.js';

/** The part of the defender a player does not see, with a weight. */
export interface DefenderGuess {
  readonly weight: number;
  readonly item: string;
  readonly ability: string;
  readonly nature: string;
  readonly evs: CalcStats;
  readonly ivs: CalcStats;
}

export interface MoveDamage {
  readonly slot: number;
  readonly id: string;
  readonly category: MoveCategory;
  readonly mean: number | null;
}

export interface DamageExplanation {
  readonly took: 'rule' | 'only-move' | 'first-listed';
  /** Empty unless `took` is `'rule'`; `mean` is null for a status move. */
  readonly moves: readonly MoveDamage[];
}

type MoveAction = Extract<LegalAction, { kind: 'move' }>;

const NO_EVS: CalcStats = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const MAX_IVS: CalcStats = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };

const mean = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

/** The mean of the rolls; a multi-hit move: the sum of the means of its hits. No rounding. */
function score(rolls: DamageRolls): number {
  return rolls.kind === 'single' ? mean(rolls.rolls) : rolls.hits.reduce((sum, hit) => sum + mean(hit), 0);
}

/** The action as the simulator takes it: kind and slot, with the modifier only when there is one, never `possiblyIllegal`. */
export function plain(action: LegalAction): Action {
  if (action.kind === 'default') return { kind: 'default' };
  if (action.kind === 'switch') return { kind: 'switch', slot: action.slot };
  return action.modifier === undefined
    ? { kind: 'move', slot: action.slot }
    : { kind: 'move', slot: action.slot, modifier: action.modifier };
}

/** HP from a fraction of the maximum, never 0 for a Pokemon that has not fainted. */
export function hpFromFraction(maxHp: number, numerator: number, denominator: number): number {
  return Math.max(1, Math.floor((maxHp * numerator) / denominator));
}

function effectsOf(states: readonly { readonly id: string; readonly layers: number }[]): CalcEffects {
  return Object.fromEntries(states.map((c) => [c.id, { layers: c.layers }]));
}

/**
 * The rule of `oracle-max-damage`, from a player's view: the plain damaging move with the highest mean damage
 * (weighted over the guesses at what the view does not show), the lowest slot on a tie; never a gimmick.
 */
export function decideByDamage(view: PlayerView, defenders: readonly DefenderGuess[]): Explained<DamageExplanation> {
  const first = view.legalActions[0];
  if (first === undefined) throw new Error('decideByDamage was offered no legal actions');
  // The guesses are checked on every request, so a bad guess cannot hide behind a request that never scores.
  for (const guess of defenders) {
    if (!Number.isFinite(guess.weight) || guess.weight < 0) {
      throw new Error(`decideByDamage: a defender guess weight must be finite and not negative, not ${String(guess.weight)}`);
    }
  }
  const moves = view.legalActions.filter((a): a is MoveAction => a.kind === 'move' && a.modifier === undefined);
  const firstMove = moves[0];
  if (view.requestKind !== 'move' || firstMove === undefined) {
    return { action: plain(first), explanation: { took: 'first-listed', moves: [] } };
  }
  // One plain move listed (a locked or recharge request, or a single move): the choice cannot depend on a query.
  if (moves.length === 1) return { action: plain(firstMove), explanation: { took: 'only-move', moves: [] } };

  const request = view.activeRequest;
  if (request === null) throw new Error('decideByDamage: a move request has no active request');
  const other: SideId = view.side === 'p1' ? 'p2' : 'p1';
  const own = view.team.find((p) => p.active);
  const ownTracked = view.tracked.sides[view.side].active;
  const target = view.tracked.sides[other].active;
  if (own === undefined || ownTracked === null) throw new Error('decideByDamage: no active Pokemon of its own in the view');
  if (target === null) throw new Error('decideByDamage: a move request with no opposing active Pokemon in the view');
  if (own.maxHp === null) throw new Error('decideByDamage: the active Pokemon has no maximum HP in its request');
  const ownMaxHp = own.maxHp;

  const attacker: CalcPokemon = {
    species: ownTracked.species,
    level: own.level,
    item: own.item,
    ability: own.ability,
    nature: '',
    evs: NO_EVS,
    ivs: MAX_IVS,
    boosts: ownTracked.boosts,
    status: own.status,
    hp: own.hp,
    terastallized: own.terastallized,
    gender: own.gender,
    volatiles: {},
    maxHp: ownMaxHp,
    stats: own.stats,
    statsGiven: true,
  };
  const attackerConditions = effectsOf(view.tracked.sides[view.side].conditionStates);
  const defenderConditions = effectsOf(view.tracked.sides[other].conditionStates);
  const field = {
    weather: view.tracked.weather === null ? null : { id: view.tracked.weather },
    terrain: view.tracked.terrain === null ? null : { id: view.tracked.terrain.id },
  };

  // Only a damaging move to score needs a defender guess with weight; the early returns above need none.
  const totalWeight = defenders.reduce((sum, guess) => sum + guess.weight, 0);
  const scored: MoveDamage[] = [];
  let best: MoveAction | undefined;
  let bestMean = -Infinity;
  for (const action of moves) {
    const id = request.moves[action.slot - 1]?.id;
    if (id === undefined) throw new Error(`decideByDamage: the request lists no move in slot ${action.slot}`);
    const category = moveCategory(id);
    if (category === 'Status') {
      scored.push({ slot: action.slot, id, category, mean: null });
      continue;
    }
    let weighted = 0;
    for (const guess of defenders) {
      const defender: CalcPokemon = {
        species: target.species,
        level: target.level,
        item: guess.item,
        ability: guess.ability,
        nature: guess.nature,
        evs: guess.evs,
        ivs: guess.ivs,
        boosts: target.boosts,
        status: target.status,
        hp: hpFromFraction(
          maxHpOf({ species: target.species, level: target.level, evs: guess.evs, ivs: guess.ivs }),
          target.hp,
          target.maxHp,
        ),
        terastallized: target.teraType,
        gender: '',
        volatiles: {},
      };
      const rolls = damageRolls({
        attacker: { active: attacker, conditions: attackerConditions },
        defender: { active: defender, conditions: defenderConditions },
        field,
        move: id,
      });
      weighted += guess.weight * score(rolls);
    }
    if (!(totalWeight > 0)) throw new Error('decideByDamage: the defender guesses carry no weight');
    const value = weighted / totalWeight;
    scored.push({ slot: action.slot, id, category, mean: value });
    if (best === undefined || value > bestMean || (value === bestMean && action.slot < best.slot)) {
      best = action;
      bestMean = value;
    }
  }
  return { action: plain(best ?? firstMove), explanation: { took: 'rule', moves: scored } };
}
