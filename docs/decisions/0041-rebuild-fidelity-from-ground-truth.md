# 0041. Rebuild fidelity from ground truth

Date: 2026-12-08. Status: accepted.

## Context

Decision 0040 records what `rebuild(description)` sets and what it leaves as a gap. This record gives how well that
works: the first half of the specification's seventh test, which builds a battle from a description made from ground
truth and asks whether it plays the next turn as the real battle does. The second half, from a player's view, comes
with the code that builds a description from a view. Wave 7 of the implementation plan for Stage 2 (branch
`stage2/rebuild`).

## Decision

1. **The test** (`packages/sim-adapter/test/rebuild-fidelity.test.ts`). It plays seeded games of
   `gen9randombattle` with random legal choices for both sides. A position is any point where both sides have an
   ordinary move request: not team preview, not a forced switch, not a wait. At each one:
   - `describeTruth` (in `testkit`) makes a description from the real battle, looking from `p1`, and the seed it gives
     is the state the real battle's random-number generator is in at that moment.
   - `rebuild` builds a new battle from the description alone. The rebuilt battle therefore draws the same random
     numbers the real one is about to.
   - The same random choices are played on a copy of the real battle and on the rebuilt one. What is compared is the
     lines each battle's log gains (lines that start `|t:|`, the clock, left out) and then the looking side's request
     (without its request counter).
   - Each position is classified as identical, set aside for a named line (point 3), or a difference nothing
     explains. A throw from `rebuild` is an error, never a skipped position.
2. **The sample and the result.** The games use seeds 9000 plus the game number, and teams from `randomTeam` with
   seeds `2g + 800` and `2g + 801`. The smoke tier plays 6 games and the full tier 60.
   - Full: 3407 positions, 3405 identical (99.9%), one set aside, one counted against the rate.
   - Smoke: 350 positions, 349 identical (99.7%), one set aside (the same kind as the full tier's).
   - The test asserts that the rate of identical positions is at least 95% (full tier only), that no `rebuild`
     throws, and that the looking side's rebuilt request shows the stats of its real request at every position. A
     set-aside position is not counted as identical.
   - Game 0 is pinned at 53 positions, all 53 identical, so a change to the sample or to `rebuild` shows at every
     tier.
   - No position is skipped to raise the rate. The 95% bar is a floor under the measured 99.9%, not a target.
3. **Every difference, with its count and cause** (full tier).
   - *Set aside, 1 position: `palafin-hero-message`.* A Palafin that has been in as Hero, and is benched, prints
     `|-activate|<ident>|ability: Zero to Hero` once when it comes back in, and only if its message flag was not
     already set. The real battle clears that flag when Palafin switches out; a description cannot tell this case
     apart, so `rebuild` sets the flag on any Hero that has appeared (decision 0040, point 11), and the real log has
     the line and the rebuilt one does not. It
     is set aside only if the description names a benched Palafin-Hero that has `appeared`, the line is for that
     Pokémon of that side, and the real log holds more such lines than the rebuilt one. A surplus in the rebuilt
     log, a line for another Pokémon or side, or any other extra line is a difference.
   - *Counted against the rate, 1 position: Battle Bond.* Game 21, turn 33. The rebuilt Greninja prints the
     Battle Bond trigger (`-ability`, three boosts and an `-activate`) when it scores a knockout; the real one had
     already scored its first and did not. Whether it has (`bondTriggered`) is a per-Pokémon history a description
     does not carry. It is the Battle Bond gap of decision 0040, point 11, and the difference is not one line, so it
     is not named as a group.
   - *Not in this sample, 0 positions: `illusion-level-mod-hint`.* The simulator prints the Illusion hint at most once
     per battle, so a rebuilt battle (which starts with no hints printed) can print it where the real one did not, or
     the reverse. It is a property of a battle's history, not an error in what `rebuild` sets, and the next-turn
     comparison in `rebuild.test.ts` sets it aside in either log (`rebuild.test.ts`: 4 positions at the full tier,
     3 at the smoke tier). It did not arise in this sample; the rule is kept so it would be named if it did.
4. **A defect the test found and the fix.** Game 7, turns 55 and 56: a rebuilt Ditto printed a silent
   `typechange` at the end of the turn that the real one did not. Transform copies the target's apparent type, and the
   target had Terastallized since, so the copied apparent type was its Tera type and the simulator's end-of-turn check
   saw a difference from the types the description gave. The fix: a transformed Pokémon takes the described types as
   its apparent type unless it is itself Terastallized. A test in `rebuild.test.ts` fails without the fix. Before the
   fix 3403 positions were identical; after it, 3405.
5. **One classifier for both comparisons** (`packages/sim-adapter/test/next-turn.ts`, `classify`). The next-turn
   test in `rebuild.test.ts` and this test use it, so a rule is written once. It takes the two lists of lines and
   returns identical, a set-aside group, or unexplained. Its rules:
   - Only the first difference decides: the lists are walked line by line, and the first pair that differs and is not
     a set-aside line ends the comparison as unexplained, with that pair.
   - Only a surplus is set aside: a line of a named kind is dropped from one log only while that log holds more of
     the kind than the other; equal counts in a different place are a difference.
   - The rest must be identical after the set-aside lines are removed; the Hero line is taken from the real log only.
   - If the lines match, the looking side's request is compared too; a difference there is unexplained.
   Its own tests cover the Hero line in the real log only, in the rebuilt log only, for another side or Pokémon and
   with another extra line, and the Illusion hint in one log and in both.

## Consequences

- A look-ahead that rebuilds a position from ground truth plays its next turn as the real battle does in 99.9% of
  the positions of this sample, and every one of the differences is named above. A rebuild from a player's view has
  more to guess (decision 0040, points 7 and 10) and is measured separately.
- The Battle Bond and Palafin-Hero differences are known gaps, not tolerated noise: if either gains a fix, the
  printed counts change with it. The test asserts only game 0's counts and the 95% floor at the full tier.
- Any change to `rebuild`, `truthOf` or the sample moves the counts; the full-tier line printed by the test gives the
  new ones, and the test fails if the rate falls below 95%.
- The next free decision number is 0042.
