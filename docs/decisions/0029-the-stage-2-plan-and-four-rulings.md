# 0029. The Stage 2 plan, and four rulings on the specification

Date: 2026-12-05. Status: accepted.

## Context

Decision 0028 made `docs/STAGE2_SPEC.md` the specification of Stage 2 and named the implementation
plan as the next step. While the plan was written, every file, exported name and signature it names
was checked against the code. Four places were found where the specification could not be built as
written, or where two of its parts disagreed. The owner ruled on each on 2026-12-05.

## Decision

1. **Stage 2 is built from an implementation plan.** It divides the stage into waves, one
   `stage2/*` branch and one pull request each, and assigns every test of spec section 7, every
   stop-and-ask gate and every choice left to the builder to a task. The plan is a working
   document and is kept outside the repository, as the Stage 1 plan now is: `docs/STAGE1_PLAN.md`
   leaves the tree with this record. What a plan decided is in the decision records.
2. **`calc-adapter` may say a move's category.** Spec 6.9 has `max-damage` and `belief-max-damage`
   choose as `oracle-max-damage` does, and that rule leaves status moves out by `moveInfo` from
   `sim-adapter`. Spec 6.1 keeps `reasoning-agents` away from `sim-adapter`, and spec 6.2, point 4,
   gave `calc-adapter` no way to say what kind of move it is. Ruling: `calc-adapter` gains one more
   export, a move's category read from the calculator's own data. The alternative, scoring every
   move and letting a status move count as 0 damage, was rejected: the three max-damage agents
   would then differ in their rule, not only in what they know.
3. **`calc-adapter` may say the maximum HP it computes.** Spec 6.9 has `max-damage` use the opposing
   Pokémon's HP fraction with a fixed guess for its spread. The calculator takes current HP as a
   whole number and works out the maximum itself, and "described by its stats" (spec 6.2, point 4)
   does not help for a Pokémon whose stats are not known. Ruling: `calc-adapter` gains a second
   export, the maximum HP the calculator computes for a described Pokémon. The agent turns the
   fraction into HP by a rounding rule it records. The set table stays as spec 6.5 describes it.
4. **Two agents read the set table, not three.** Spec 6.5 and 6.9 say "the three agents" are made
   from the table and name it in `AgentInfo.datasets`. `max-damage` uses nothing from the table and
   `oracle-look-ahead` takes true sets from `truth`. Ruling: `belief-max-damage` and `look-ahead`
   are made from the table and name it; `oracle-look-ahead` is made without it and its `datasets`
   is empty.
5. **`truthOf` may grow further, additively.** Spec 6.2, point 3, lets `truthOf` gain the set each
   Pokémon was created with. Test 2 also needs a ground-truth check for effects on the whole field
   (`truthOf` reports the weather and the terrain and no other), and the from-truth half of test 7
   needs values `truthOf` does not report (the counters of sleep and bad poison, the turns a
   Pokémon has been active, its last move, an item lost or eaten). Ruling: `truthOf` gains further
   fields where a tracker check or the from-truth description needs one. Nothing is removed or
   renamed, and each field is listed in the decision of the wave that adds it. Reading the values
   out of the snapshot text in tests was rejected: it would put knowledge of the simulator's
   internal layout outside `sim-adapter`.

## Consequences

- The text of spec 6.2, 6.5 and 6.9 is read with these rulings. The specification's status line
  points here.
- Oracle agents are handed `truthOf`, so they see every field it gains. That is ground truth going
  where ground truth already goes.
- `calc-adapter` still exports nothing that reads a battle: both new exports answer from the
  calculator's data and from the description they are given.
- Building starts with wave 1 of the plan. The next free decision number is 0030.
