# 0007. The legal-action rejection test, and two things it changed in the adapter

Date: 2026-12-02. Status: accepted.

## Context

S0-08 asks for a test round 2 lacked: besides asserting that the simulator accepts every action
`legalActions` generates, sample syntactically valid choices that were not generated and assert that
the simulator rejects them. The criterion is 100% accepted and 100% rejected under
`view: 'omniscient'`, with `maybeTrapped` and Revival Blessing each covered by a named test. The
handoff does not say which choices count as candidates, how a choice is tried, or what to do when the
simulator accepts a choice that was not generated. The test is
`packages/testkit/test/legal-actions.test.ts`.

## Decision

1. **The candidates.** Every choice an `Action` can express, apart from `default`: moves 1 to 4, each
   plain and with `mega`, `zmove` and `terastallize`, and switches 1 to 6. That is 22 choices, the
   same at every kind of request: team preview, a move, a forced switch.
   - `default` is not a candidate. The simulator accepts it at every request and picks for the side,
     which the test asserts at every decision point. `legalActions` lists it only at team preview,
     where it is the only action listed.
   - Choices an `Action` cannot express are outside the test: a team order, the X and Y Mega choices,
     Ultra Burst, Dynamax, a move by name, a target. `legalActions` already throws for a request that
     offers one of those gimmicks (decision 0005).
2. **How a choice is tried.** On its own battle, restored from a snapshot of the decision point,
   because a refused choice can leave the other side's accepted choice recorded. When the other side
   has to act too, it is given its first legal action. Accepted means `step` returned, so the turn
   also ran without an error. Refused means `step` threw `IllegalChoiceError` naming the side under
   test. Any other error fails the test.
3. **The walk.** Seeded random games, as in the other ports. At every decision point, for each side
   that has to act, every listed action must be accepted, and choices drawn from the candidates that
   were not listed must be refused. The draws use their own generator, so the number of choices tried
   does not change the game that is played. The test also asserts that the walk met each kind of
   request the format has (Random Battle has no team preview), and one test pins the counts of one
   game, and with them the seeds and the draw order.
   - Smoke tier: 4, 2 and 2 games (Random Battle, National Dex AG, OU), 4 unlisted choices per side
     at each decision point.
   - Full tier: 20, 10 and 10 games, every unlisted choice.
   - The assertions are the same in both tiers.
4. **Found: the simulator accepts a modifier on a forced move and drops it.** A Pokémon locked into
   a move (Outrage, the second turn of Fly) has one move, and so has one left with Struggle. Given
   `move 1 terastallize` or `move 1 mega`, the simulator records the plain move and reports success,
   whether or not the Pokémon could use the modifier at all. It does the same with `move 1 zmove`
   only when the Pokémon holds the Z-Crystal for that move; without one it refuses the choice itself.
   Before the fix, a run
   that tried all 22 candidates at every decision point of 18 games (about 69,000 choices; a throwaway
   script, not in the repository) found 35 unlisted choices accepted, every one of this kind, and no
   listed action refused.
   - Chosen: `step` reports it. `step` now takes the steps of the simulator's `Battle.choose` one at
     a time (`Side.choose`, `isChoiceDone`, then `allChoicesDone` and `commitChoices`, which is also
     what the simulator's own `makeChoices` does). Between recording a choice and running the turn it
     reads the action the simulator recorded. If the action was given a modifier and the recorded one
     does not carry it, `step` throws `IllegalChoiceError` with a reason of its own, and the turn does
     not run. The adapter repeats no rule of the game: it only checks that what was recorded is what
     was asked.
   - Not chosen: leaving these choices out of the candidates. That is an exclusion made to pass, and
     it would leave an invalid choice turned into an ordinary valid outcome, which the Stage 1 arena
     requirements forbid.
   - Not chosen: listing them in `legalActions`. They do nothing, and Tera would be listed for a
     Pokémon that has already used it.
   - Not chosen: refusing in `step`, before submission, any modifier the request does not offer. The
     simulator would then never be asked about those choices, and the case in point 5 where the
     request does offer Tera and the simulator still drops it would be missed.
5. **Found by a named test: `maybeDisabled` has to be resolved.** Imprison disables the moves its
   target shares with its user, and the target is not told which. Its request lists such a move as
   usable and says `maybeDisabled`; the simulator refuses the move. The seeded walks produced no
   refused listed action, so this came from the scripted case, not from them.
   - `view: 'omniscient'`: a move whose real slot is marked as disabled by a hidden source is not
     listed. This reads stored state only and runs no simulator event.
   - If that leaves no usable move, the request still lists the moves, and the simulator takes any of
     them as Struggle and drops a modifier. The omniscient list is then every listed move without a
     modifier. A move turned into Struggle is also a choice not taken as asked, but `step` does not
     refuse it: this is how the simulator lets a Pokémon with no usable move act at all, and refusing
     it would leave the side without a move.
   - `view: 'player'`: only the request is read, so every move the request shows as usable is
     listed, and each carries `possiblyIllegal: true`. Z-Moves are not flagged and are listed from the request in both views,
     because the simulator's choice code does not apply a disabled base move to them. That was read
     from the code and is untested: no test has a Z-Move and Imprison together.
6. **Named tests**, each tried against all 22 candidates: team preview; `maybeTrapped` with a real
   Arena Trap and with one that is only possible; Revival Blessing (the fainted teammate accepted;
   the healthy one, the user itself and every move refused); `maybeDisabled` with one move disabled
   and with no usable move left; a forced move. Two more tests show that the check can fail: for a
   listed action the simulator refuses, and for a legal action missing from the list.

## Consequences

- `IllegalChoiceError` no longer always carries the simulator's reason. Decision 0005 is amended in
  its points 4 and 5 and in its note about `maybeDisabled`.
- `step` no longer calls `Battle.choose`, so it depends on that function's body in the pinned
  simulator (pokemon-showdown 0.11.11). The ports of Experiments A and B did not change by one count
  with the new `step`: the pinned playout record, the golden values and the B2 checkpoint counts are
  as before.
- `default` outside team preview stays what it was: accepted by `step`, not listed by `legalActions`.
- Without the two adapter changes the new test file fails in five tests: the walks in Random Battle
  and National Dex AG, both `maybeDisabled` cases and the forced move. This was run once.
- Measured on Windows, smoke tier: 631, 256 and 345 decision points; 4,488, 1,631 and 2,393 listed
  actions, all accepted; 2,524, 1,024 and 1,380 other choices, all refused, of which 1, 2 and 0 for a
  dropped modifier. The test file takes about 23 seconds, which brings `npm test` to about 25.
- Measured on Windows, full tier: 2,720, 2,104 and 1,728 decision points; 19,195, 13,411 and 11,640
  listed actions, all accepted; 40,645, 32,897 and 26,396 other choices, all refused, of which 14, 45
  and 0 for a dropped modifier. `npm run test:slow` takes about 170 seconds, against 18 before.
- Whether the seeded walks ever reach a `maybeDisabled` request was not measured. The named tests
  cover it.
- Linux is untested until CI runs.
