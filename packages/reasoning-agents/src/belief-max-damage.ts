import type { PlayerAgent, SideId } from '@battlelens/core';
import { beliefsOf } from '@battlelens/beliefs';
import type { Belief, SetTable } from '@battlelens/beliefs';
import { createPlayerView } from '@battlelens/player-view';
import type { TrackedPokemon } from '@battlelens/player-view';
import { decideByDamage } from './damage-rule.js';
import type { DamageExplanation, DefenderGuess } from './damage-rule.js';
import { playerAgentOf, requireRandomBattle } from './explained.js';
import type { ExplainedAgent } from './explained.js';

export interface BeliefDamageExplanation extends DamageExplanation {
  /** About the opposing active Pokemon; null when the decision asked no question (`took` is not `'rule'`). */
  readonly belief: Belief | null;
}

/**
 * One guess per set still possible, with the set's weight. The set gives the nature, EVs and IVs, and the item and
 * ability, with what the view has seen in front of it: an item the view shows gone is no item, an item the view shows
 * held is that one, and an ability the view shows as not original is that one. An original ability keeps the set's id
 * (As One is shown as `asone` while the set holds `asoneglastrier` or `asonespectrier`).
 */
export function defendersOf(belief: Belief, tracked: TrackedPokemon): DefenderGuess[] {
  return belief.sets.map(({ set, weight }) => {
    const item = tracked.item.state === 'gone' ? '' : tracked.item.state === 'held' ? tracked.item.id : set.item;
    const ability = tracked.ability !== null && !tracked.ability.original ? tracked.ability.id : set.ability;
    return { weight, item, ability, nature: set.nature, evs: set.evs, ivs: set.ivs };
  });
}

export function beliefMaxDamageExplained(table: SetTable): ExplainedAgent<BeliefDamageExplanation> {
  return {
    info: { id: 'belief-max-damage', version: '1', settings: {}, datasets: [table.id] },
    start(game) {
      requireRandomBattle(game, 'belief-max-damage');
      const view = createPlayerView(game);
      return (observation) => {
        const now = view(observation);
        const other: SideId = now.side === 'p1' ? 'p2' : 'p1';
        const target = now.tracked.sides[other].active;
        // With no opposing active Pokemon (a forced switch) no move is scored, so no guess is needed.
        if (target === null) {
          const decided = decideByDamage(now, []);
          return { action: decided.action, explanation: { ...decided.explanation, belief: null } };
        }
        const belief = beliefsOf(now, table).find((b) => b.name === target.name);
        if (belief === undefined) throw new Error(`belief-max-damage: no belief for the opposing active Pokemon ${target.name}`);
        const decided = decideByDamage(now, defendersOf(belief, target));
        return {
          action: decided.action,
          explanation: { ...decided.explanation, belief: decided.explanation.took === 'rule' ? belief : null },
        };
      };
    },
  };
}

export function beliefMaxDamage(table: SetTable): PlayerAgent {
  return playerAgentOf(beliefMaxDamageExplained(table));
}
