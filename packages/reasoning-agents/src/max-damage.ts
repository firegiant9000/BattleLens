import type { PlayerAgent } from '@battlelens/core';
import { createPlayerView } from '@battlelens/player-view';
import { decideByDamage } from './damage-rule.js';
import type { DamageExplanation, DefenderGuess } from './damage-rule.js';
import { playerAgentOf, requireRandomBattle } from './explained.js';
import type { ExplainedAgent } from './explained.js';

/**
 * What max-damage assumes about an opposing Pokemon beyond what it has seen. It uses nothing from the set table:
 * no item, an ability with no effect on damage, no nature, the format's usual spread (84 EVs and 31 IVs in each stat).
 */
export const FIXED_GUESS: Omit<DefenderGuess, 'weight'> = {
  item: '',
  ability: 'illuminate',
  nature: '',
  evs: { hp: 84, atk: 84, def: 84, spa: 84, spd: 84, spe: 84 },
  ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
};

export const maxDamageExplained: ExplainedAgent<DamageExplanation> = {
  info: {
    id: 'max-damage',
    version: '1',
    settings: { guess: { ...FIXED_GUESS, evs: { ...FIXED_GUESS.evs }, ivs: { ...FIXED_GUESS.ivs } } },
    datasets: [],
  },
  start(game) {
    requireRandomBattle(game, 'max-damage');
    const view = createPlayerView(game);
    return (observation) => decideByDamage(view(observation), [{ weight: 1, ...FIXED_GUESS }]);
  },
};

export const maxDamage: PlayerAgent = playerAgentOf(maxDamageExplained);
