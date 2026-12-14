export type { Explained, ExplainedAgent } from './explained.js';
export { playerAgentOf, requireRandomBattle } from './explained.js';
export type { DamageExplanation, DefenderGuess, MoveDamage } from './damage-rule.js';
export { decideByDamage, hpFromFraction } from './damage-rule.js';
export type { BeliefDamageExplanation } from './belief-max-damage.js';
export { beliefMaxDamage, beliefMaxDamageExplained, defendersOf } from './belief-max-damage.js';
export type { LookAheadExplanation } from './look-ahead.js';
export { lookAhead, lookAheadExplained } from './look-ahead.js';
export { FIXED_GUESS, maxDamage, maxDamageExplained } from './max-damage.js';
