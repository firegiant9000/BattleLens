# 0028. The Stage 2 specification

Date: 2026-12-05. Status: accepted.

## Context

Stage 1 is merged on `main` (`8128e61`), and decision 0027 records the review fixes that followed
it. Decision 0026 left two things to the Stage 2
specification: whether more constructed teams are needed, and what becomes of the known gaps of
`docs/STAGE1_SPEC.md`, section 11. The owner and the author worked out what Stage 2 is on
2026-12-05. This record says what was decided, what was looked at before the document was
approved, and what the document leaves open.

## Decision

1. **`docs/STAGE2_SPEC.md` is the specification Stage 2 is planned and built from.** The owner
   approved sections 1 to 5 and then sections 6 to 11 on 2026-12-05.
2. **What Stage 2 is.** The first agents that reason from a player's view, built as a ladder in
   `gen9randombattle`: `max-damage` (the tracked view and the calculator), `belief-max-damage`
   (beliefs about the opposing sets) and `look-ahead` (a one-turn payoff table over opposing teams
   sampled from the beliefs), with `oracle-look-ahead` as the ceiling of the last. The pieces they
   are made of take and return plain data, so that they can be used without an agent.
3. **The owner's decisions** (spec section 5):
   - the three parts in this order: the tracked view, beliefs, a look-ahead;
   - the agent is the focus, and the analysis pieces stay usable on their own;
   - the stage ends when the ladder is built and measured, with no strength target; the one hard
     floor is that `look-ahead` beats `moves-first` on the reporting seeds, in a match with at most
     5% of its pairs incomplete;
   - the look-ahead rebuilds the position in a battle of its own (approach B of spec 4.1);
   - a full reporting run may take one night in one process;
   - one command shows what an agent believed and what its payoff table held at a decision.
4. **The 5% rule.** A match with more than 5% of its pairs incomplete has no reported number. The
   owner accepted it after the review below.
5. **Teams are deferred again.** Stage 2 stays in `gen9randombattle`, whose teams are generated.
   `gen9ou` and `gen9nationaldexag` keep their one pair of fixture teams each, and no format's
   support level changes. This answers decision 0026, point 2, for Stage 2.
6. **Stage 1's interfaces are not changed**: the observations, the agent interfaces, the record
   (schema 1), `playGame`, `playMatch`, `pairStatistics` and the `agents` row of the import table.
   One thing grows: the ground truth an oracle agent is handed gains the set each Pokémon was
   created with (spec 6.2).
7. **The calls the author made while writing** are listed in spec section 5 and were approved with
   the document, not one by one.

## What was looked at before approval

None of this is in the repository, and none of it is a result of Stage 2. The numbers are reasons
for choices in the specification.

- **A spike on rebuilding a position.** In `gen9randombattle`, 60 seeded random games and 1,041
  decision points. A battle built from the two true teams and a state set field by field, given the
  real battle's random-number state, played the next turn identically in 97.3% of the positions
  with exact opposing HP, and in 91.5% as one player sees it with opposing HP taken from the
  percentage. No rebuild threw. Building a battle took 0.6 to 0.7 ms and playing a turn the same.
  It did not cover a guessed opposing team, a state read from the tracker, or any agent's play.
- **A check on sampling the generator.** 60,000 seeded teams held about 6,000 distinct sets, a
  median of 6 per species. A table from 50,000 of them held 99.94% of the sets of the other 10,000
  teams. Generating a team took 0.6 ms.
- **An independent review of sections 1 to 5**, by a reader who had not seen the discussion. It
  found that none of 1,041 failed rebuilds bounds the failure rate near 0.3%, where a look-ahead
  needs a few per million, and that a rung which fails in hard positions would be scored on the
  easy ones. The specification now measures the failure rate before any look-ahead agent is built
  and has the 5% rule. The review also led to the narrow `payoff` package (spec 4.4), to calling
  rung 3 a bundle, to rungs 1 and 2 using `oracle-max-damage`'s rule, and to comparing
  `oracle-look-ahead` with `look-ahead` through the same opponents.
- **A builder's reading of the whole document.** It found that ground truth could not give a
  Pokémon's original set, which is why `truthOf` gains it, and asked how agents get the set table
  and how the inspect command rebuilds an agent; the specification now says.

## What the specification leaves open

- To the builder, each recorded in a decision when it is made (spec section 10): the fixed guess of
  `max-damage`, the score of a cell and the rule that reads a table, how many opposing teams the
  look-ahead samples, the size of the set table, and the division into waves.
- To the owner, when a floor of spec section 7 is missed: the builder stops and asks.
- The known gaps of spec section 11. The largest are that no rung chooses which Pokémon comes in
  at a forced switch, and that rung 3's score cannot be split into its parts.

## Consequences

- The next step is the implementation plan, a working document kept outside the repository.
- `README.md`, `docs/ARCHITECTURE.md` and `docs/INFORMATION_BOUNDARIES.md` still describe Stage 1 as
  the current stage. They change with the code, as spec section 9 says.
- The next free decision number is 0029.
