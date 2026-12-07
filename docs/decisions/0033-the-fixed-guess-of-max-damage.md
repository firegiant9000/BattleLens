# 0033. The fixed guess of `max-damage`

Date: 2026-12-06. Status: accepted.

## Context

Tasks S2-15 and S2-16 of the implementation plan for Stage 2 (branch `stage2/max-damage`) add the package
`reasoning-agents`, the rule of `oracle-max-damage` from a player's view, and the first agent built on it,
`max-damage`. The specification (6.9) leaves the guess about what the player has not seen to the builder:
a rule recorded here, using nothing from the set table. Decision 0029 (points 2 and 3) gave the two
`calc-adapter` exports the rule needs. This record gives the guess and why, how HP is rebuilt from a
fraction, and what the agent does when its own active Pokémon is transformed.

## Decision

1. **The fixed guess** (`FIXED_GUESS` in `packages/reasoning-agents/src/max-damage.ts`), applied to the
   opposing active Pokémon whatever its species: no item, the ability `illuminate`, no nature, 84 EVs and
   31 IVs in each stat. It is also the `settings.guess` that the agent's `info` records.
   - The ability is one with no effect on damage, so the guess adds no ability immunity, boost or
     reduction that nothing has shown. A guess that named a real ability would change the damage of some
     moves against some defenders and none against others, a choice the agent has no evidence for.
   - No item, for the same reason: an item changes damage only when it is a particular one.
   - No nature (the neutral one): the nature is unseen and a neutral nature does not favour either side.
   - The format's sets carry 85 EVs and 31 IVs in each stat. The guess uses 84 EVs, which gives the same
     stats: the simulator counts floor(EV / 4) of a stat, and floor(84 / 4) = floor(85 / 4) = 21. The guess is
     not a function of the defender, and nothing was tuned: it was fixed from the plan's starting point
     before any game of the measurement was looked at.
   - The attacker is not guessed: it is the agent's own Pokémon, described by the stats of its request.

2. **`hpFromFraction`** (`packages/reasoning-agents/src/damage-rule.ts`). The view shows the opposing
   Pokémon's HP as a fraction of its maximum; the calculator takes whole-number HP and works out the
   maximum from the description. The maximum comes from `maxHpOf` for the defender's species, level and the
   guessed spread, and the HP is `max(1, floor(maxHp * numerator / denominator))`: rounded down, never 0
   for a Pokémon that has not fainted. A defender at full health stays at full health under any guess.

3. **The agent.** `max-damage` calls `requireRandomBattle` (any other format throws an `Error` naming
   `gen9randombattle`), makes one player's view, and at each observation answers
   `decideByDamage(view, [{ weight: 1, ...FIXED_GUESS }])`. It keeps nothing outside that function. Its rule
   is that of `oracle-max-damage`: the plain damaging move with the highest mean damage, the lowest slot on
   a tie, never a gimmick; one plain move or a request that is not a move request is taken without a query.
   The weights of a guess list must each be finite and not negative, checked at every request whether or not it
   scores a move; a damaging move to score also needs a total weight above zero (an empty list is accepted
   where no query is made).

4. **Its own Pokémon, when transformed.** The attacker is built from the request: its stats and maximum HP
   are the request's, its level, item, ability, status, HP, Tera state and gender are the request's, its
   stat stages and its **species are the tracked ones**. After Transform the tracked species is the
   target's, and the request's moves are the copied moves. The stats of the request are those the simulator
   reports for the Pokémon before it transformed, so the damage is computed for the target's species with
   the transformer's own stats. This is what the code does; it is not corrected. The test plays a game
   in which a Ditto in the agent's team transforms and checks that the game is not compromised, that
   at every observation the agent's decision equals that of `decideByDamage` on a second view the test builds,
   that the own tracked species is then the opposing one, and that at least one decision taken while
   transformed is by the rule. A maximum HP that is null (a fainted
   Pokémon) is never replaced by a default: an active Pokémon without a maximum HP throws.

## Consequences

- `max-damage` differs from `oracle-max-damage` only in what it knows, as the specification asks.
- A change to the guess changes the agent's `info` and so its identity in a record.
- The transformed case may misjudge the damage of a transformer. It stays in this form until a measurement
  says it matters; the agent never answers with an action the request does not list.
