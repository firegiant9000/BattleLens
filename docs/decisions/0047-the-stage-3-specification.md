# 0047. The Stage 3 specification

Date: 2026-12-11. Status: accepted.

## Context

Stage 2 is built and measured on `stage2/ladder` (`b7885e9`); decision 0046 records its reporting
run and its close-out. `docs/STAGE2_SPEC.md` left things out on purpose (its section 2) and listed
what it knew was missing (its section 11), and `docs/ARCHITECTURE.md`, section 7, lists what the
build left open. The owner and the author worked out what Stage 3 is on 2026-12-11. This record
says what was decided, what was looked at before the document was approved, and what the document
leaves open.

## Decision

1. **`docs/STAGE3_SPEC.md` is the specification Stage 3 is planned and built from.** The owner
   approved sections 1 to 5 and then sections 6 to 11 on 2026-12-11.
2. **What Stage 3 is.** Three parts in `gen9randombattle`, in this order, each ending in its own
   measurement:
   - **Rung 3 taken apart.** Every combination of the three kinds of choice the payoff table
     opened (status moves, switches, Terastallization), and the rule changed at the two ends,
     measured by matches between agents that differ in one thing. The table, the score and the
     rule are measured together as the bare table, and reported as a bundle.
   - **A stronger agent, one ingredient to a rung.** Rung 4, `look-ahead-switch-in`, chooses its
     replacement at a forced switch. Rung 5, `look-ahead-whole-team`, has the opposing Pokémon that
     have not appeared in its rebuilt battle, sampled. Rung 6, `look-ahead-deep`, plays each cell
     of its table forward for `D` more turns by one fixed policy. `oracle-look-ahead-deep` is the
     ceiling of rung 6.
   - **A review of a recorded game**, for the owner: flags where the table's forecast, the beliefs
     or the lack of the true team went wrong; the win chance at each decision, counted by playing
     the rest of the game again many times; and each large fall sorted into not knowing, the
     choice, or the turn.
3. **The owner's decisions** (spec section 5):
   - the three parts and their order;
   - the top rung looks further by playing each cell forward (approach B of spec 4.1), not by a
     table inside every cell and not by a tree search;
   - the finish line: every variant and every rung exists, passes its tests and has its numbers
     reported, whatever they are. One agent beats another as in Stage 2. The one hard floor is that
     `look-ahead-deep` beats `look-ahead` on the reporting seeds, playing it directly, in a match
     with at most 5% of its pairs incomplete. There is no other strength target;
   - compute: a match is played by up to 16 workers, the work of a decision is fixed by its
     settings and never by a clock, a reporting run fits one night of about twelve hours, and part
     2's run may be stopped after a match and go on for a second night;
   - the review is a command for the owner, reads only games the arena recorded, and answers "why
     was this game lost" only from what it measures;
   - Stage 4 is named: inference from damage, from the order of moves and from the opponent's
     choices; other formats and constructed teams; a user interface with the spectator view, then
     play on a local server. Stage 3 designs none of it.
4. **Teams are deferred a third time.** Stage 3 stays in `gen9randombattle`. The teams question of
   decision 0026 goes to the Stage 4 specification.
5. **Stage 1's interfaces are not changed.** Two things grow beside them: `playMatch` takes an
   optional number for its first pair, so that a worker playing part of a match writes the records
   the whole match would; and the arena gains a function that submits a recorded game's choices up
   to a decision and plays the rest with new random numbers. No package is added, and the import
   table keeps its rows.
6. **The agents of Stage 2 keep their ids, their versions and their play.** The reporting seeds of
   Stage 2 count as seen: Stage 3 has tuning and reporting ranges of its own (spec 6.11), and no
   number of Stage 3 is reported on Stage 2's.
7. **The calls the author made while writing** are listed in spec section 5 and were approved with
   the document, not one by one. Three of them changed text the owner had already approved in
   sections 1 to 5, and the owner ruled on each: part 2's second night; that the kinds of fall are
   counted over games of `look-ahead` and only the flags over games of the top rung; and that a
   fall is "not knowing" only when the oracle twin picks the better row more often than the agent
   itself does.

## What was looked at before approval

None of this is in the repository, and none of it is a result of Stage 3. The numbers are reasons
for choices in the specification.

- **A timing run.** On the owner's machine (24 logical processors), the same 8 games of
  `look-ahead` against `moves-first` at `K` = 8, in 1, 4, 8 and 16 processes at once: 310, 1,138,
  1,419 and 2,482 games an hour. Sixteen processes gave about eight times one. It was one run at
  each level, it did not look at memory, and it did not reproduce the slowdown of the six tuning
  runs of decision 0044.
- **A spike on playing a cell forward.** At `b7885e9`, a copy of `look-ahead` with a play-forward
  of `D` turns, the opposing team as Stage 2 rebuilds it, and two policies. A decision that builds
  a table took 0.389 s at `D` = 0 and 0.989 to 1.085 s at `D` = 4, in 4 games at each setting. A
  cell stopped at a dead end in 4.2% of cases at `D` = 0 and in 30.4% and 56.6% at `D` = 4, which
  is why the whole opposing team comes before depth. Against `look-ahead` on 24 pairs of the
  tuning seeds at `D` = 4 the two policies scored 0.625 (0.479 to 0.771) and 0.500 (0.375 to
  0.625). No play-forward threw. At that size it shows neither that playing forward beats one turn
  nor the opposite, so the hard floor is a real question.
- **An independent review of sections 1 to 5**, by a reader who had not seen the discussion. It
  found that part 1 as first written could not separate the simulator from the score and the rule,
  and that the review's win chance had no stated mechanism, cost or least count. The specification
  now names the bare table as a bundle and measures a difference by a direct match, and it defines
  how the rest of a game is played again and what a review costs. The review also led to the
  first-pair number of `playMatch`, to `K`, the score and the rule being fixed from rung 3 to rung
  6, to fixing the floor's depth before the reporting run, to the gates on the unseen species and
  on the play-forward's failures, and to playing `look-ahead-deep` without the whole team.
- **A builder's reading of the whole document**, checked against the code. It found that a
  continuation held the opponent's recorded reply for one side of a game and not for the other, so
  that a win chance meant two things; the arena's new function now submits no choice of the
  reviewed decision point for either side. It found a test that could not pass, and that "not
  knowing" was counted too widely. It also found that a record carries its provenance, so the
  Stage 2 ladder is pinned by log hashes and a resumed run refuses any difference in provenance;
  that a rule's value could not be read from `payoff`; that the forecast flag would fire on
  Pokémon the table does not hold; and that the arithmetic for part 2's night left out the cost of
  the whole team's columns and of the tables for a replacement.

## What the specification leaves open

- To the builder, each recorded in a decision when it is made (spec section 10): the play-forward's
  policy and the two depths, chosen on the tuning seeds; which kinds of request other than a
  replacement after a faint the rebuild covers; how workers are started and how a run's folder is
  laid out; the margin of the forecast flag; and the division into waves.
- To the owner, when a gate or a floor of spec sections 6 and 7 is missed: the builder stops and
  asks. The gates are the gain of 16 workers, the unseen-species measurement, the share of
  replacements that are chosen, the play-forward's failure rate, the rebuild fidelity floors, two
  nights for part 2 at `D` = 2, twelve games in part 3's night, and the hard floor.
- To the Stage 4 specification: whether the rule that nothing is downloaded and no team is
  invented can stand in a format without a generator, and whether BattleLens ever connects to a
  server it does not run itself.
- The known gaps of spec section 11. The largest are that the bare table stays a bundle; that the
  play-forward's policy is simple and one, so a missed floor would not say whether depth or the
  policy is the reason; that "the turn" holds every better row the review did not have the
  continuations to show; and that the kinds of fall are counted for rung 3, on about a dozen
  games.

## Consequences

- The next step is the implementation plan, a working document kept outside the repository.
- Stage 3 starts from `stage2/ladder` as it is when its open pull requests are merged.
- `README.md`, `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md`
  describe Stage 2 as the current stage. They change with the code, as spec section 9 says.
- The next free decision number is 0048.
