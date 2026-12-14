# Stage 3 specification: apart, deeper, and why

Date: 2026-12-11. Status: approved by the owner on 2026-12-11, sections 1 to 5 and then sections
6 to 11 (decision 0047). Nothing in this document is built.

This is the specification Stage 3 is planned and built from. It starts from what Stage 2 left out
on purpose (`docs/STAGE2_SPEC.md`, section 2), from that document's known gaps (section 11), and from
what Stage 2 measured (decisions 0040 to 0046). Where it says "the builder decides", the choice is
left to whoever implements the task, and is recorded in `docs/decisions/` (decision 0047 records
this specification; the next free number is 0048).

The words of the Stage 2 specification keep their meaning: a **set**, a **position**, a **rung**.
Five more are used throughout:

- An **ingredient** is one thing an agent does that another agent does not.
- A **replacement** is the Pokémon a side sends in when its request is a forced switch.
- A **play-forward** is what follows the first turn of a payoff cell: the same rebuilt battle is
  played on for more turns, both sides choosing by one fixed, simple policy.
- A **worker** is one of several processes that play the games of a match at the same time.
- The **win chance** of a position, between two named agents, is the share of games the first one
  wins when the rest of the game is played from that position many times, each time with fresh
  random numbers for the battle and for both agents.

## 1. Intent

Stage 2 built a ladder and measured it. Stage 3 does three things with it, in this order:

1. **Take rung 3 apart.** `look-ahead` beat `belief-max-damage` by more than any other step of the
   ladder, and it is a bundle. Part 1 measures the parts of it that can be separated: the table
   itself, the three kinds of choice the table opened (status moves, switches, Terastallization),
   and the weight the rule puts on the opponent's worst reply.
2. **Build a stronger agent**, one ingredient to a rung:

   | Rung | Agent | What it adds to the rung below |
   | --- | --- | --- |
   | 3 | `look-ahead` (Stage 2) | as Stage 2 left it |
   | 4 | `look-ahead-switch-in` | it chooses its replacement at a forced switch |
   | 5 | `look-ahead-whole-team` | the opposing Pokémon that have not appeared are in the rebuilt battle, sampled |
   | 6 | `look-ahead-deep` | each cell of the table is played forward for `D` more turns |

   A seventh agent, `oracle-look-ahead-deep`, is rung 6 given the whole true opposing team in place
   of its samples. It is an oracle agent and the ceiling of rung 6.
3. **Say why a game was lost.** A review command reads a recorded game and shows, decision by
   decision, where the engine's picture of the battle was wrong and where the game turned. It is a
   tool for the owner to check the engine's reasoning. It is not a feature for a player.

The order is the owner's (section 5, point 1). Part 1 goes first because it is cheap and its answer
says which ingredients are worth making stronger. Part 3 goes last so that it explains the
strongest agent, in the terms part 1 measured.

Why now. Reporting run 1 (decision 0046) left three things in plain sight.

- **The gain is in the look-ahead, and nobody knows where.** `look-ahead` scores 0.7525 against
  `belief-max-damage` (interval 0.7150 to 0.7900). Rung 2 scored 0.5195 against rung 1.
- **What knowing the opposing sets is worth was not resolved.** `oracle-look-ahead` scores 0.7775,
  0.9000 and 0.7675 against the three opponents where `look-ahead` scores 0.7525, 0.8875 and
  0.7475: higher by 0.0125 to 0.0250 each time, with every pair of intervals overlapping, and the
  difference is not tested at 200 pairs. It is small beside rung 3's step. So Stage 3 does not put
  sharper beliefs about the sets first, and leaves inference to Stage 4 (section 5, point 2).
- **The agent is blind in known places.** It takes the first listed Pokémon at every forced
  switch, which the Stage 2 spike met at about one decision in seven. It looks one turn ahead. Its
  rebuilt battle holds no opposing Pokémon that has not appeared, so in it the opponent's team ends
  with the last one seen.

And a run of the ladder took 8 hours 21 minutes in one process, which leaves no room to look
further. Stage 3 changes how a run is computed before it asks for more of it (section 5, point 5).

## 2. Goals, non-goals, anti-goals

**Goals**

- The parts of rung 3 have measured scores: the bare table (the simulator's turn, read by the score
  and the rule, with only the choices rung 2 has) against rung 2; each of status moves, switches
  and Terastallization, alone and together; and the rule's weight on the worst reply. The bare
  table is itself a bundle, and the document says so wherever its number appears.
- An agent chooses its replacement at a forced switch from what the simulator does with each
  candidate. Where it cannot, it takes the first listed, and that is counted.
- The beliefs cover the opposing Pokémon that have not appeared: which species they may be, from the
  pinned simulator's own generator, scored against ground truth.
- A rebuilt battle can hold a whole opposing team, and can start at a forced switch.
- A payoff cell can be played forward by a fixed policy for a fixed number of turns. The work a
  decision does is fixed by its settings and never by a clock.
- Rungs 4, 5 and 6 and `oracle-look-ahead-deep` exist. Each rung is measured in the arena against
  the rung below it, playing it directly, on seeds that nothing was tuned on. Rung 6 is also
  measured at a second, smaller depth and without the whole team, so that depth and the whole team
  can each be read with and without the other.
- A match can be played by several workers and gives the records one process gives. The ladder
  writes each match when it finishes, and a run that stopped can go on from the matches it wrote.
- One command reviews a recorded game: it flags the decisions where the table's forecast, the
  beliefs or the lack of the true team went wrong, gives the win chance at each decision with its
  interval, and sorts each large fall into not knowing, the choice, or the turn (section 5, point
  6). Over a fixed sample of lost games, the shares of those three are reported, and the win
  chance is checked against how the recorded games ended.
- A failure inside any of these pieces compromises the game and is counted, as in Stage 2. How
  often the play-forward fails is measured before any agent is built on it.

**Non-goals.** Not built in Stage 3, not even as placeholders. The first three are planned for
Stage 4 (section 5, point 2):

- Inference from damage amounts, from the order in which Pokémon moved, or from what the opponent
  chose to do. Beliefs still use only what the stream states outright.
- Any format other than `gen9randombattle`, and any new source of teams. The teams question of
  decision 0026 is deferred a third time, to Stage 4.
- A user interface, the spectator view, a review of a game that the arena did not record, and play
  against a person or a server of any kind.
- A tree search, a search that runs to a time limit, and a full table inside every cell (section
  4.1).
- A learned evaluator or policy, training, a dataset, a dataset writer. The model registry stays
  empty.
- The opponent's Terastallization in a rebuilt battle, and beliefs that weigh a team as a whole
  (which species go together).
- Taking the bare table apart: the simulator's turn against the calculator's number with nothing
  else changed (section 4.3).
- A strength target beyond the one hard floor (section 5, point 4).
- Team order at team preview, doubles, Dynamax, and the X and Y Mega choices, as before.
- Running an agent in a process of its own for isolation. Workers split a match's games; inside a
  worker, agents are called as in Stage 1.

**Anti-goals.** Those of the Stage 2 specification (section 2) all stand. Stage 3 has also failed,
even if it runs, when any of these is true:

- A game's record depends on how many workers played the match, on which worker played the game,
  or on how fast the machine was.
- A run that was stopped and went on gives a different result from a run that was not stopped, or
  goes on with another commit, salt or setting than it started with.
- A variant of part 1 differs from `look-ahead` in more than the ingredients its name says.
- A rung of part 2 adds two things at once, or is reported without the rung below. `K`, the score
  and the rule are the same from rung 3 to rung 6.
- The depth of the hard floor is chosen after a result on the reporting seeds was seen.
- The play-forward's policy uses anything about which agent it is playing against, or the opposing
  side in a play-forward acts on anything outside the sample it was built from.
- The review states a cause it did not measure, gives a win chance without its interval, or names
  a fall that its interval does not separate from no fall.
- Something the review reads from ground truth reaches an agent, or is printed without being
  marked as ground truth.
- An agent of Stage 2, made with its recorded settings, plays a game differently than it did before
  Stage 3.
- A number is reported on seeds that an agent, a policy or a depth was tuned on. The reporting
  seeds of Stage 2 count as seen: Stage 3 was designed after reading run 1.

## 3. Constraints

- The principles of Stages 0 to 2 stand: every mechanical number comes from the simulator or the
  calculator; analysis code sees only what a player can see; nothing fails silently; no features,
  abstractions or empty packages for later.
- Stage 1's interfaces do not change: `PlayerObservation`, `PlayerAgent`, `OracleObservation`,
  `OracleAgent`, the game record (schema 1), `playGame`, `playMatch` and `pairStatistics`. If the
  builder finds that one of them has to change, the builder stops and asks the owner. Two things
  grow beside them without a change to those types:
  - `playMatch` numbers a pair by its place in the list it is given. It takes an optional number
    for its first pair, 0 when left out, so that a worker playing part of a match writes the
    records the whole match would.
  - The arena gains a function that plays a recorded game up to one decision and then plays the
    rest with new random numbers (section 5, point 6). `playGame` is not changed, and what the new
    function plays is not written as a game record.
- Stage 2's packages change only where section 6 says so. The four agents of Stage 2 keep their
  ids, their versions and their play: the game hashes pinned for them do not change. Where a pinned
  count changes, the change and its reason are recorded in a decision.
- The import rules and error rules of `docs/ARCHITECTURE.md` (sections 2 and 3) apply to new code.
  `payoff` stays the one package that reaches the simulator for a player-view agent, and its
  exports stay a short list that a test pins.
- Failures stay strict, as in Stage 2 (its section 5): nothing is drawn again, skipped or replaced,
  and a match with more than 5% of its pairs incomplete has no reported number.
- No wall-clock value appears in a record or in an assertion, and none decides what an agent does.
- Nothing is downloaded, and no team or set is written by hand. What Stage 3 knows about opposing
  teams comes from the pinned simulator's generator, run locally with recorded seeds.
- `experiments/` is read-only. Nothing in it is ported or imitated.
- **Compute.** Stage 3 has three reporting runs, one for each part: the variants of part 1, the
  ladder of part 2, and the review measurement of part 3. Each fits in one night, about twelve
  hours, on the owner's machine, with at most 16 workers; part 2's run may be stopped after a
  match and go on for a second night (4.2, 6.4), and no run takes more. The number of workers is an option of the
  command and changes only how long a run takes. Section 6 fixes the number of pairs of every
  match. `K` stays 8 from rung 3 to rung 6; the builder fits the depth `D` to the night by measuring
  first, and asks the owner before lowering a number of pairs. Tests follow the Stage 0 tiers, and
  the smoke tier stays fast enough to run on every push.
- The repository is public. Work is done on `stage3/*` branches, one pull request per wave, merged
  by the owner.

## 4. Approaches considered

Five questions decided the shape of the stage.

### 4.1 How the top rung looks further ahead

Today a decision builds one table: a cell for each pair of choices, played for one turn over `K`
sampled opposing teams. A decision that builds a table takes about 0.72 s at `K` = 8 (decision
0043: mean 723.5 ms; decision 0044: 712.3 ms), and a cell 2.04 ms (decision 0043), which puts such
a decision near 44 cells a sample. Over all the decisions of a game, those with one legal action
included, the mean is 0.522 s (decision 0044).

| Approach | What it gives | What it costs |
| --- | --- | --- |
| A. A table inside every cell: after a cell's turn, a whole table for the next turn | The second turn is treated as fully as the first | About 44 times the work for each turn added. Two turns are near half a minute a decision; three are out of reach |
| **B. Play each cell forward**: after a cell's turn, the same battle is played on for `D` more turns by one fixed, simple policy for both sides, and the outcome is read at the end | The cost grows in a straight line with `D` at most. The table keeps its shape, so the rule, the inspect command and the review read it as before. Depth is one number, so the ladder can measure what depth buys | The policy is simple: it does not plan. What lies far ahead leans towards what simple play gives |
| C. A tree search with a fixed number of steps | The work goes where the choices are close | The pinned simulator plays a turn in about a millisecond, so a decision gets hundreds of steps; engines that search this way are built on simulators written for speed and take far more. No table is left for the inspect command and the review. More is left to judgment |

**Chosen: B** (the owner's decision, 2026-12-11). A buys one more turn and no more. C may be right
later: if B stops gaining as `D` grows, that is the evidence for it, and Stage 3 will have the
measurement. B's weakness can be measured, and the ladder measures it (section 6).

**The spike.** It is not in the repository and its numbers are a reason for this choice, not a
result of Stage 3. At `b7885e9` it copied `look-ahead` and its table outside the repository and
added a play-forward of `D` turns, with the opposing team as Stage 2 rebuilds it (no Pokémon that
has not appeared) and the first listed replacement everywhere. It tried two policies, the same for
both sides: `random-move`, a seeded draw among the legal moves, and `strong-move`, the move with the
highest base power times type effectiveness. With `D` = 0 it played both games of one pair exactly
as `look-ahead` does, by log hash.

- **Cost**, from 4 games against `moves-first` at each setting, run alone: a decision that builds a
  table took 0.389 s at `D` = 0, 0.872 s at `D` = 2 and 1.085 s at `D` = 4 with `random-move`, and
  0.989 s at `D` = 4 with `strong-move`. That is 2.5 to 2.8 times one turn for four more turns. It
  is a lower bound: many of those cells stopped early (below), and with the whole opposing team in
  the battle they will not. A straight line gives five times.
- **Where a cell stops.** A cell stops at a dead end when the last opposing Pokémon that has
  appeared faints: the rebuilt battle has nobody to send in. In those games that was 4.2% of the
  cells at `D` = 0, 13.7% at `D` = 2, and at `D` = 4 it was 30.4% with `random-move` and 56.6% with
  `strong-move`. The better the policy plays, the sooner the cell runs out of opponent. This is
  why the whole opposing team comes before depth (section 5).
- **Against `look-ahead`**, playing it directly on 24 pairs of the tuning seeds at `D` = 4:
  `random-move` scored 0.625 (interval 0.479 to 0.771; 4 pairs lost, 10 drawn, 10 won) and
  `strong-move` 0.500 (0.375 to 0.625; 4, 16, 4). Both intervals hold 0.5. No game was compromised
  and no play-forward threw, in any run.

What the spike did not cover: opposing Pokémon that have not appeared, a chosen replacement, any
other depth played against `look-ahead`, any other seeds or salt, and a policy that uses the
calculator. At 24 pairs it does not show that playing forward beats one turn, and it does not show
the opposite. The hard floor of section 5 is therefore a real question, not a formality.

### 4.2 How a run fits the night

Stage 2's reporting run took 8 hours 21 minutes in one process (decision 0046), of an allowed
twelve. A play-forward multiplies the work of a decision.

| Approach | What it gives | What it costs |
| --- | --- | --- |
| A. One process, and a longer limit | Nothing new to build | A weekend for one run, and Stage 2 allowed three runs. A run that dies late loses everything (`docs/ARCHITECTURE.md`, section 7, "Left open") |
| **B. Workers**: several processes play the pairs of a match at once | The games of a match do not depend on each other: each has its own seeds, and an agent keeps nothing across games (Stage 2, test 14). So the records can be the same as one process gives, and a test can say so | A runner to build. The machine is shared with whatever else runs on it, so a run's time is not a constant |
| C. A search that stops at a time limit | Each decision uses the time it is given | The same seeds give different games on a busy machine. That breaks replay, the inspect command and the rule that no wall-clock value decides anything |

**Chosen: B, with the night kept** (the owner's decision, 2026-12-11). The work of a decision is
fixed by its settings. The ladder also writes each match as it finishes and can go on after a stop,
which approach A would have needed even more.

**A timing run.** It is not in the repository and its numbers are a reason for this choice, not a
result of Stage 3. On the owner's machine (24 logical processors) it played the same 8 games of
`look-ahead` against `moves-first`, at `K` = 8, in 1, 4, 8 and 16 processes at once, each process
playing all 8.

| Processes | Time for all to finish | Games an hour | Against one process |
| ---: | ---: | ---: | ---: |
| 1 | 93 s | 310 | 1.0 |
| 4 | 101 s | 1,138 | 3.7 |
| 8 | 162 s | 1,419 | 4.6 |
| 16 | 186 s | 2,482 | 8.0 |

That is one run at each level, with an editor open on the same machine. It says workers help and
that 16 of them give about eight times one process, not sixteen. In Stage 2, six tuning runs started
together took about 23 hours each because they slowed one another (decision 0044), far more than
this run would predict; this run did not see that, and does not explain it. It did not look at
memory. The builder measures again on the built runner before a number of this document depends on
it (section 6).

**What the night holds, roughly.** A game of `look-ahead` against `moves-first` took 15.1 s alone
(decision 0044). If a deep decision costs five times a one-turn decision, a game with one deep
agent is over a minute, and a 200-pair match is about an hour with 16 workers at the rate above.
The Stage 3 ladder has to be about ten such matches or fewer, or `D` has to be smaller. That is
arithmetic, not a measurement, and it leaves out two things that both make a decision dearer from
rung 4 up. With the whole opposing team in the battle a table has more columns, a switch to each
Pokémon that has not appeared, and its cells no longer stop early. And at a forced switch rung 4
builds a table for each candidate, about half as many tables again over a game. Together they may
double the work. So part 2's run may not fit one night even at a small `D`, and section 3 allows
it a second. The builder measures before section 6's numbers are used.

### 4.3 How the bundle is taken apart

Rung 3 differs from rung 2 in these ways. It builds a table: the simulator plays the turn against
each reply the opponent has, over `K` sampled sets, where rung 2 asks the calculator for a mean
over its beliefs and has no opponent. It reads the table with a score that counts its own HP and
its own faints, and with a rule. And it can choose a status move, a switch or Terastallization,
which rung 2 never does.

The table, the score and the rule cannot be had one without the others: a table needs something to
read it, every cell already holds an opposing reply, and nothing but the simulator fills a cell.
Part 1 calls them together **the bare table** and measures them as one. What it can separate is
the three kinds of choice, and how much weight the rule puts on the worst reply (the rule `mean`
in place of `half-and-half`, decision 0044; both still see every reply).

| Approach | What it gives | What it costs |
| --- | --- | --- |
| A. A chain from rung 2 to rung 3, adding one kind of choice at a time | Few agents, and it reads like the ladder | What a kind of choice is worth depends on where in the chain it was put, and the chain has one order |
| B. Take one kind of choice out of `look-ahead` at a time | Few agents | It never plays the bare table, so the largest part stays unmeasured; and it cannot show a choice that only helps beside another |
| **C. Every combination of the three kinds of choice** (eight agents, of which `look-ahead` is one and the bare table another), **and the rule changed at the two ends** | The bare table is played against rung 2. Each kind of choice is measured with and without the others | Seven new variants and two more for the rule |

**Chosen: C** (a call made while writing; section 5).

- **A difference is measured by a match, not by two.** Two variants that differ in one kind of
  choice play each other directly: twelve matches for the eight agents. The bare table plays
  `belief-max-damage`, and each rule variant plays the agent it was made from. Two separate matches
  against a common opponent do not test a difference (decision 0046, point 10).
- **What will not show.** At 200 pairs a match near 0.5 has an interval about 0.05 wide on each
  side (Stage 2, section 11). A kind of choice worth less than that is reported as not resolved.
- **Cost.** A game between two one-turn look-aheads is about 30 s alone (twice the 15.1 s of
  decision 0044), so a 200-pair match is about 25 minutes with 16 workers, and the fifteen matches
  about six hours. This is part 1's own night (section 3).
- A variant is the deciding code of `look-ahead` with a setting. Each has an id of its own, since
  a match cannot hold two agents with one id.

### 4.4 How the review says why a game was lost

| Approach | What it gives | What it costs |
| --- | --- | --- |
| A. The agent's own scores over the game: where its table's value fell | Nearly free | It is the opinion of the thing under review. A game lost because the table was wrong would look fine until the end |
| **B. Play the rest of the game again** from the true position at a decision, many times, with the same two agents and fresh random numbers | The win chance is a count of games the arena played. A fall, and what a different choice would have done, are measured the same way | Many games for one review. The count has an interval, which has to be shown and has to be narrow enough to say something |
| C. Rules that name a cause from the log ("lost its only answer to the sweeper") | Reads well | It is a second engine of judgment written by hand, and nothing checks it |

**Chosen: B** (the owner's decision, 2026-12-11, with the levels of section 5, point 6). The review
may show A's numbers beside B's, marked as the agent's own. C is an anti-goal.

**How the rest of a game is played again.** Two things make it possible without changing a Stage 1
interface, and both are new:

- The arena gains a function that submits a recorded game's choices up to a decision, checks that
  the simulator takes each as the record says, gives the battle new random numbers, and plays on
  with the two agents. The simulator adapter can already give a battle a new seed.
- An agent keeps what it knows in the function `start` returns, and that cannot be copied. So each
  player-view agent gains a **caught-up** form beside its explained form: given the game's start
  and the observations so far, it builds its view from them without deciding anything, and then
  decides from the next observation on, with a new seed. A view depends on the observations alone,
  so a caught-up agent holds the view the playing agent held. Without this, every continuation
  would decide the whole game again from the first turn.

**Cost.** This is the expensive part of the stage, and the numbers are arithmetic from the timings
above, not measurements. A continuation from the middle of a game is about half a game. For a game
of about 29 decisions a side: 30 continuations at every decision, 150 at each end of the two
largest falls, and at each of those falls 100 for each of three rows and 16 for each other legal
action come to about 2,400 continuations, or 1,200 games' worth. With 16 workers that is over half
an hour for a game of `look-ahead` against `belief-max-damage`, and for a game of
`look-ahead-deep` four hours at the least and perhaps most of a night (4.2). The flags alone need no continuation and take about as long as playing the game
three times.

### 4.5 Where the opposing Pokémon that have not appeared come from

| Approach | What it gives | What it costs |
| --- | --- | --- |
| **A. The set table's own counts**: how often each species appears in the generator's sample, leaving out the species already seen on that side | No new data: the table of Stage 2 already holds the counts. The species' sets and weights are the ones the beliefs use | The weights ignore what the generator does across a team, as the set weights already do |
| B. A table of whole teams, or of which species go together | Closer to the generator | A large table for an effect nobody has measured. It is listed as a gap, and the measurement of A says how much it misses |
| C. Call the generator when a sample is needed | The generator's own teams | An agent cannot reach the generator (Stage 2, section 4.4), and the generator cannot be asked for a team that holds the Pokémon already seen |

**Chosen: A** (a call made while writing; section 5). How well it does is measured against ground
truth before rung 5 is built (section 5).

## 5. Decisions made with the owner

Made on 2026-12-11.

1. **Scope and order.** Stage 3 is three parts in this order: take rung 3 apart; build a stronger
   agent; review a recorded game. Each part ends in its own measurement, so the stage can stop
   after any part and still say honestly what it showed.
2. **Stage 4 is named now.** What the owner wants and Stage 3 leaves out is planned as Stage 4, in
   three parts: inference from damage, from the order of moves and from the opponent's choices;
   other formats and constructed teams; and a user interface with the spectator view, then play on
   a local server. This document does not design them. Two things about them are not decided:
   whether the rule that nothing is downloaded and no team is invented can stand once a format has
   no generator, and whether BattleLens ever connects to a server it does not run itself. Both need
   the owner's ruling in the Stage 4 specification.
3. **The top rung looks further by playing forward** (approach B of 4.1), and the opposing Pokémon
   that have not appeared are part of Stage 3 because of it: a battle that is played forward ends
   too early when the opponent's team stops at the last Pokémon seen.
4. **The finish line.** Stage 3 is done when every variant of part 1 and every rung of part 2
   exists, passes its tests and has its numbers reported, whatever they are, and the review command
   passes its tests and its measurement is reported. One agent **beats** another as in Stage 2: the
   whole 95% interval of its mean pair score is above 0.5. Each rung adds one ingredient and is
   measured against the rung below, playing it directly; a rung that does not beat the rung below
   is recorded as a finding. There is one hard floor: `look-ahead-deep` beats `look-ahead` on the
   reporting seeds, playing it directly, in a match with at most 5% of its pairs incomplete. If it
   does not, the builder stops and asks the owner. There is no other strength target.
5. **Compute.** A reporting run fits one night of about twelve hours on the owner's machine, with
   at most 16 workers; the number of workers is adjustable and changes nothing but the time. Part
   2's run may be stopped after a match and go on for a second night; the owner agreed to that
   with sections 6 to 11, after the arithmetic of 4.2 was corrected. The
   work of a decision is fixed by its settings, never by a clock. The ladder writes each match as
   it finishes and can go on after a stop. The builder measures before a reporting run and asks
   the owner if a run does not fit the night.
6. **The review is for the owner.** It is a command, not an interface. It reads games the arena
   recorded and nothing else. It may show ground truth beside what the agent believed, marked as
   ground truth and never handed to an agent. It answers "why was this game lost" only from what it
   measures:
   - **The flags**, at each decision of the reviewed side: the table's forecast for the two choices
     that were played missed what happened; the beliefs had ruled out or nearly ruled out the
     truth; the same agent with the true team would have chosen differently.
   - **The other game of the pair**, as a fact and not as a cause: the same two teams with the
     agents exchanged, and who won it.
   - **Where it was lost**: the win chance at each decision of the reviewed side, with its
     interval. The win chance at the first decision is what the two teams were worth between these
     two agents.
   - **What each large fall was**, in three kinds (below).

**Calls made while writing this document.** The owner did not rule on these one by one; they are
approved with the document.

- The format is `gen9randombattle` only.
- **Part 1** is every combination of the three kinds of choice, with the rule changed at the two
  ends, measured by direct matches (4.3). The bare table is reported as a bundle. The variants are
  not rungs and have no hard floor.
- **Three runs, and up to four nights.** Each part has its own reporting run. Parts 1 and 3 each
  fit a night; part 2's may be stopped and go on for a second (point 5, section 3, 4.2). That the
  stage has three runs is a call made here.
- **The order of the rungs of part 2**: the replacement first, then the whole opposing team, then
  depth. The replacement needs nothing from the other two. Depth needs the whole team (point 3).
  Part 2 is a chain, with the weakness 4.3 names for chains, and two things answer it. Rung 5 is
  expected to show little at one turn, where 4.2% of cells reach a dead end (4.1); its result is
  read as what the whole team is worth at one turn, and no more. And the ladder also plays
  `look-ahead-deep` without the whole team, so that depth and the whole team can each be read with
  and without the other.
- **`K`, the score and the rule do not change from rung 3 to rung 6**: `K` = 8, `hp-and-fainted`,
  `half-and-half`. Only `D` is fitted to the night.
- **How rung 4 values a replacement.** For each candidate, the battle is rebuilt at the forced
  switch, the candidate is sent in, and a one-turn table is built for the turn that follows; the
  candidate's value is the value the rule gives that table's chosen row. The agent sends in the
  candidate with the highest value. That is one table for each candidate, at about one decision in
  seven. It uses no play-forward, so rung 4 does not depend on rung 6.
- **Replacements inside a cell and inside a play-forward**, for both sides, are the first listed
  up to rung 5, as in Stage 2. In rung 6 the play-forward's policy names them. Rung 4 changes only
  what the agent does at its own real forced switch.
- **At a replacement in the middle of a turn** (after a move that switches its user out) the agent
  chooses as far as the rebuild can describe the position. The builder finds out how far that is
  before the rung is built; where it cannot, the agent takes the first listed and the case is
  counted.
- **Unseen opposing Pokémon** are drawn from the set table's own counts (4.5). The measurement of
  that is run before rung 5 is built and has a gate: the true species of an opposing Pokémon that
  has not appeared has a weight above zero in at least 99% of the cases, and the mean weight on
  the true species is higher than an even weight over the species still possible would give.
  Under either, the builder stops and asks the owner.
- **The play-forward's policy** is one fixed policy for both sides. The builder chooses it on the
  tuning seeds from candidates that section 6 bounds, and records every candidate with its numbers,
  as Stage 2 did for the score and the rule. Inside a sample the opposing side may know that
  sample's sets: they are drawn from the agent's own beliefs, so nothing true is in them.
- **The play-forward's failure rate** is measured before rung 6 is built, as Stage 2 measured the
  table's: at the ladder's settings, at most 5 decisions in 6,000 may throw, over at least 200
  games. Over that, after the defects it shows are fixed, the builder stops and asks the owner.
- **The depths are fixed before the reporting run.** The builder chooses `D` and one smaller depth
  on the tuning seeds and records both in a decision. `look-ahead-deep` is the agent at `D`: the
  hard floor and "beats the rung below" are about that agent. The smaller depth is reported beside
  it and is not a rung.
- **The oracle.** `oracle-look-ahead-deep` is given the true opposing team whole, Pokémon that have
  not appeared included, and is compared with `look-ahead-deep` through the same opponents, as in
  Stage 2. The flag "would have chosen differently with the true team" exists for the two agents
  that have an oracle twin, `look-ahead` and `look-ahead-deep`; for any other agent the review
  says that it has none.
- **Workers** are a matter of the suites under `bench/`, and no package starts a process.
  `playMatch` gains the number of its first pair and nothing else (section 3).
- **Going on after a stop.** A run goes on only at the commit, the salt, the seeds and the
  settings it started with, from a clean tree, and plays again any match it had not finished
  writing. Otherwise it refuses.
- **Seeds.** The reporting seeds of Stage 2 are retired. Stage 3 has tuning and reporting ranges of
  its own (section 6), and Stage 2's rungs are played again on the new reporting seeds wherever a
  Stage 3 agent is compared with them.
- **The win chance and its interval.** A win chance is a count over a fixed number of
  continuations, shown with its 95% interval. The review looks at every decision with a first,
  smaller number, and then again at both ends of the largest falls with a larger one. It names a
  fall only when the interval of the difference, from the larger number, lies above zero. Section
  6 gives the least numbers, so that a review cannot be made too thin to name anything. The
  continuations of a review are fixed by its settings and a seed: the same review twice gives the
  same numbers.
- **The three kinds of fall.** At a named fall, the review plays continuations in which the
  reviewed side takes a given row at that decision and both agents then play on.
  - **Not knowing**: the agent's oracle twin picks another row, that row's win chance is above
    the played row's, the interval of the difference lying above zero, and the twin picks that row
    more often than the agent itself does when both decide again from other seeds. The last
    condition keeps a row the agent's own dice would have found from being counted as knowledge.
  - **The choice**: otherwise, some other row's win chance is above the played row's in the same
    sense. The row is picked on one batch of continuations and measured on a second, so that the
    best of several noisy numbers is not taken at its word.
  - **The turn**: otherwise. No row the review measured does better, so the fall came after the
    choice: the dice and the opponent's reply, which the review does not split.
- **Part 3's measurement** is run on fixed samples of the games of part 2's reporting run, and fits
  a night. For the top rung it counts how often each flag is raised, over games it lost. The kinds
  of fall are counted over games that `look-ahead` lost, since a full review of one game of the
  top rung is four hours or more (4.4). And over a larger sample of positions it sets the win chance
  beside how the recorded games ended. Section 6.14 gives the sizes.
- The review supports every agent the ladder plays, since each side has to be caught up. For an
  agent without a table it gives the other game of the pair and the win chance, and no flag that
  needs a table.
- Learning, datasets and a tree search stay out of Stage 3.

## 6. Design

### 6.1 Packages and the import table

No package is added, and the table that `scripts/check-boundaries.mjs` enforces keeps its thirteen
rows as they are. Each new piece goes where its kind already lives:

| Piece | Where |
| --- | --- |
| Which species the opposing Pokémon that have not appeared may be, and drawing them (6.7) | `beliefs` |
| A rebuilt battle with a whole opposing team, and one at a forced switch (6.6, 6.7) | `sim-adapter` |
| The tables for a replacement, the play-forward and its policies (6.6, 6.8) | `payoff` |
| The variants of part 1, rungs 4 to 6, and their caught-up forms (6.5, 6.9) | `reasoning-agents` |
| `oracle-look-ahead-deep`, and the caught-up forms of the oracle agents (6.9) | `oracle-agents` |
| The number of a match's first pair, and the function that plays the rest of a game again (6.13) | `arena` |
| Workers, a run that goes on after a stop, the measurements, the review (6.3, 6.4, 6.12, 6.14) | `bench/` |

- **`payoff` stays narrow.** Its index grows by what 6.6 and 6.8 name and by nothing else: the
  tables for a replacement, the check for a covered forced switch, a rule's value, the list of
  policies, and their types. The test that pins its exports changes in the same change. No export takes or returns a battle
  handle, a snapshot, a seed of the real battle or a generated team, as before.
- **The names `payoff` may take from `sim-adapter`** grow by `isDeadEnd`. If a policy of 6.8 needs
  another name that only reads the simulator's data (the type chart, for one), the builder adds it
  in the same change and a decision records it. No name that copies a battle, reads another battle
  or makes a team is added: not `snapshot`, `restore`, `create`, `reseed` or `generateTeam`.
- `payoff` does not import `calc-adapter`. A policy that asks the calculator is not a candidate
  (6.8, section 11).
- No package starts a process, reads a clock or reads a results folder. All of that is under
  `bench/`, which may use ground truth as the Stage 2 suites do.

### 6.2 Changes to existing packages

These are the only changes to the packages of Stages 0 to 2.

1. **`arena`: the first pair's number.** `PlayMatchOptions` gains an optional whole number, 0 when
   left out. Pair `i` of the list is recorded as pair `first + i`. Nothing else depends on it: an
   agent's seed already comes from the salt, the pair's battle seed, the side and the game.
2. **`arena`: the rest of a game, played again** (6.13). A new function. `playGame`, `playMatch`,
   `replayGame`, `pairStatistics` and the record are not changed.
3. **`sim-adapter`: `rebuild` covers more.** A description may hold opposing Pokémon that have not
   appeared (6.7), and may be at a forced switch (6.6). The description's type grows by fields that
   may be left out, and a description of Stage 2 gives the battle it gave. `rebuild` still throws
   for what it cannot build.
4. **`beliefs`: the species not seen yet** (6.7). Two new functions. `beliefsOf`, `sampleSets` and
   the set table are not changed.
5. **`payoff`: options, the replacement tables and the play-forward** (6.6, 6.8). `PayoffOptions`
   is empty today and gains fields that may be left out; a sample may also carry the Pokémon that
   have not appeared. A call as Stage 2 makes it returns the table Stage 2 got. A cell's outcome
   gains what 6.8 says, in fields that a one-turn table of Stage 2 does not carry.
6. **`reasoning-agents` and `oracle-agents`: the new agents** (6.5, 6.9). The agents of Stage 2 are
   not edited in what they decide. A caught-up form (6.13) is added beside each agent that builds
   a table.
7. **`core`**: a new reason in `AdapterErrorReason` only if the builder needs one for the
   play-forward or the unseen species (6.10). The arena keeps its own list of the reasons it
   records as a detail, and that list grows with it in the same change.

`agents`, `formats`, `tracker`, `player-view`, `calc-adapter` and `testkit` are not changed, unless
a test driver in `testkit` needs a new import; that row then grows in the same change and a
decision records it, as in Stage 2.

### 6.3 Workers

A suite that plays a match can play it with several workers: `--workers <n>`, from 1 to 16, 1 when
left out.

- The suite's own process hands out the pairs of the match. A worker is a process that is told the
  format, the two agents by id, settings and set table, the salt, the provenance, and which pairs
  to play with the number of the first one. It makes the agents itself, calls `playMatch`, and
  hands back the records.
- The suite puts the records in order of pair and game and treats them from there as it treats the
  records of one `playMatch` call. `pairStatistics` is computed once, over all of them.
- **The same records.** A match played with any number of workers, and with the pairs handed out in
  any way, gives records equal to those of one `playMatch` call over all its pairs. This holds
  because a game's record depends only on its own seeds, teams, agents and pair number, and an
  agent keeps nothing across games (Stage 2, test 14). Test 2 checks it, a compromised game
  included.
- A worker never decides how a game is played. How the pairs are handed out, and whether a worker
  is a child process or a thread with its own memory, are the builder's.
- **When a worker dies** (the process exits, or runs out of memory), or `playMatch` throws a
  `MatchError` in it, the suite could not run: it stops, exits non-zero and does not write that
  match. Nothing is played again in the same run. A game an agent compromised is not such a case;
  it is a record like any other.
- **Measured before it is relied on.** With the runner built, the builder plays one look-ahead
  match with 1 worker and with 16 and records the times and the memory the workers took together.
  If 16 workers give less than four times one, the builder tells the owner before a night is
  planned on it.

### 6.4 A run that is written as it goes

The ladder of Stage 2 held every match in memory and wrote its folders at the end
(`docs/ARCHITECTURE.md`, section 7, "Left open"). From Stage 3 on:

- A run's folders are made when it starts, one under `oracle/` and one under `player/` as before,
  each with a manifest that holds the commit, the salt, the seed range, the list of matches with
  their numbers of pairs, every agent's settings and the set table's id.
- **Each match is written when it finishes**, in the folder of its label, as a file of its own. A
  match's file is whole or absent: it is written under another name and renamed.
- **The summary is computed from the files**, after the last match, and never from memory. So a
  run that was stopped and went on writes the summary and the game files that a run without a stop
  writes, byte for byte (test 3).
- **Going on.** `--resume <run>` goes on with a run that has no summary. It refuses unless the
  salt, the seed range, the list, the numbers of pairs and the settings are those of the manifest,
  the tree is clean, and the provenance a record would carry now (the commit, the versions of Node,
  of the system and of the packages) is the provenance in the manifest, field for field. It plays
  every match that has no file, from its first pair, and then writes the summary. A manifest keeps the time the run started and lists the times it
  went on; no other file holds a time.
- A folder is never overwritten and a finished run is never resumed.
- The inspect command and the review read a match's file. The layout and the file names are the
  builder's and are recorded; `docs/REPRODUCING.md` says how the lines of decision 0046 are still
  reproduced.
- **Stage 2's ladder is not changed in what it plays.** Its eleven matches, with the salt of
  reporting run 1, give the games they gave at `121060d`: the same events, results and log hashes.
  A record also carries its provenance, which names the commit, so whole records cannot be equal.
  Test 4 pins the log hashes before the suite is touched.

### 6.5 Part 1: the variants

A variant is the deciding code of `look-ahead` with two settings: which rows its table may have,
and the rule. Nothing else differs: the beliefs, `K` = 8, how the samples and the table's seed are
drawn where a table is built, the columns, the score, and the first listed action at any request
that is not an ordinary move request.

**Rows.** `look-ahead`'s rows are its legal actions. A variant keeps:

- always, the moves that rung 2 chooses among: a move without Terastallization that `moveCategory`
  does not call a status move;
- with **status**, also the status moves;
- with **Tera**, also the Terastallizing form of every move it keeps;
- with **switches**, also the switches.

With one row kept the variant plays it and builds no table. With none it plays the first listed
move without Terastallization, or the first listed action when there is no such move, as rung 2
does. The columns are never cut: in every variant the opponent may use a status move or switch.

| Id | Status | Switches | Tera | Rule |
| --- | :---: | :---: | :---: | --- |
| `table-only` (the bare table) | | | | `half-and-half` |
| `table-status` | yes | | | `half-and-half` |
| `table-switch` | | yes | | `half-and-half` |
| `table-tera` | | | yes | `half-and-half` |
| `table-status-switch` | yes | yes | | `half-and-half` |
| `table-status-tera` | yes | | yes | `half-and-half` |
| `table-switch-tera` | | yes | yes | `half-and-half` |
| `look-ahead` (Stage 2) | yes | yes | yes | `half-and-half` |
| `table-only-mean` | | | | `mean` |
| `look-ahead-mean` | yes | yes | yes | `mean` |

- The nine new ids are agents of `reasoning-agents`, version `1`, each naming its rows and its rule
  in `AgentInfo.settings`. They share one deciding function with `look-ahead`; the variant with all
  three kinds of row and `half-and-half` is `look-ahead` itself, and a test shows that the shared
  function with those settings plays `look-ahead`'s pinned game (test 5).
- They are not rungs. None has an oracle twin or a hard floor.
- **The matches** (6.12) are the twelve pairs of the first eight that differ in one kind of row,
  the one with the extra kind being the one scored; `table-only` against `belief-max-damage`;
  `table-only-mean` against `table-only`; and `look-ahead-mean` against `look-ahead`.
- **How it is read.** `table-only` against `belief-max-damage` is the bare table: the simulator's
  turn, the opponent's replies, the score and the rule together, with rung 2's choices. Every
  printed line and every decision that gives its number says that it is a bundle. A kind of row
  has four numbers, one for each setting of the other two. A match that is not resolved is
  reported as not resolved.

### 6.6 Rung 4: the replacement

**Found out first.** Before anything is built, the builder lists the kinds of request that are not
an ordinary move request in `gen9randombattle` (a replacement after a faint, for one side or both;
a replacement in the middle of a turn after a move or an item that switches its user out; any
other) and finds, for each, whether a position at that request can be described from a player's
view and rebuilt. The list, with what is covered, is recorded in a decision. A replacement after a
faint at the end of a turn must be covered; if it cannot be, the builder stops and asks the owner.

**In `sim-adapter`.** `rebuild` takes a description at a covered forced switch and returns a
battle that is waiting for that replacement. The rules of Stage 2's 6.7 hold: the state is set
field by field, nothing is copied from another battle, and it throws for a description it cannot
build.

**In `payoff`.** One new function gives, for a view at a covered forced switch, a table for each
candidate, where a candidate is a legal switch of the request:

- For each sample the battle is rebuilt at the forced switch and the candidate is sent in. If the
  opposing side has to replace a Pokémon at the same time, it sends in its first listed (6.8 says
  what rung 6 does).
- When both sides then have an ordinary move request, a table is built for that turn as `payoffTable`
  builds one. No real request exists for that turn, so its rows are read from the rebuilt battles:
  every action that is legal for the looking side in at least one sample, in the order a request
  lists them. A row that is not legal in a sample (a switch out of a trap that sample's set has) is
  refused in that sample's cells, as in Stage 2. Its columns are as in Stage 2.
- A candidate that cannot reach that turn in a sample (it faints coming in, or the battle ends) has
  the outcome at that point in place of that sample's cells. For every row, that sample counts as
  one column with that outcome's score.
- The same view, samples, options and seed give the same tables.

A second new function says, from a view alone, whether its request is a covered forced switch. An
agent asks it before it asks for tables.

A third makes **a rule's value** readable. Every rule of Stage 2 plays a row with the highest
value of its own kind (for `half-and-half`, half the mean and half the worst reply); today only the
row comes out. The new function gives, for a table, its scores and a rule's name, the value of each
row. The rules themselves are not changed.

**The value of a candidate** is the value of the row the rule picks in its table. The agent sends
in the candidate with the highest value, the first listed on a tie.

**`look-ahead-switch-in`** is `look-ahead` with one difference. At a covered forced switch with
more than one candidate it draws `K` samples, asks for the tables and sends in the best candidate.
At any other request it does what `look-ahead` does: at a forced switch that is not covered, the
first listed. Its explained form says which of these happened and, for one that is not covered,
which kind of request it was. It never catches a throw to fall back: a throw at a covered forced
switch compromises the game (6.10).

**Counted.** The replacement measurement (6.12) counts the forced switches of rung 4 by what was
done at each.

### 6.7 The opposing Pokémon that have not appeared

**In `beliefs`.** A species' weight is the sum of the counts of its sets in the set table: how
often the generator's sample held it. Two new functions:

- From a view and the table: how many opposing Pokémon have not appeared (the side's size in the
  view, less those that have), and the weight of every species of the table that has not appeared
  on that side, the weights summing to 1.
- From that, the beliefs and a seeded generator: a draw of that many different species by weight,
  without putting one back, each with a set drawn from the start of Stage 2's 6.6 for its species.
  The sets of the Pokémon that have appeared are drawn as `sampleSets` draws them. The order in
  which an agent makes its draws is the builder's and is recorded.

The weights ignore what the generator does across a team, as the set weights do (section 11). The
only thing a view says about a Pokémon that has not appeared is that it is not one of those seen.

**In `sim-adapter`.** A description may list, for the opposing side, Pokémon that have not appeared:
a species and a set each. `rebuild` puts them on the opposing team behind those that have appeared,
at full HP, with no status and nothing used. The number the side has left is still set from the
description, and the two must agree or `rebuild` throws. With them in the battle the opponent can
switch to them, they come in when one faints, and the battle ends when the last one faints.

**In `payoff`.** A sample may carry the Pokémon that have not appeared. The columns are still read
from the rebuilt battle's legal actions, so a switch to one of them is a column of that sample. A
sample without them gives Stage 2's table.

**`look-ahead-whole-team`** is `look-ahead-switch-in` with one difference: each of its `K` samples
also holds a draw of the Pokémon that have not appeared, in every table it builds.

**For an oracle agent** the Pokémon that have not appeared are the true ones, with their true
sets, read from `truth`.

**Measured first** (6.12, the unseen measurement), with the gate of section 5. And the fidelity of
a rebuilt battle with the whole true team is tested over the positions Stage 2's test 7 had to
leave out (test 9).

### 6.8 Playing a cell forward

`payoffTable` gains two options: a depth `D`, a whole number from 0, and the name of a policy. With
`D` = 0 or the options left out, the table is Stage 2's.

- **A cell.** The position is rebuilt and the cell's turn is played as in Stage 2, and the outcome
  after that turn is kept as the cell's **first-turn outcome**. If the battle has not ended and is
  not at a dead end, it is played on: at each request, of either side and of any kind, the policy
  names the action, until `D` more turns have been played, the battle ends, or it reaches a dead
  end. The outcome then is the cell's **end outcome**. The cell also holds how many turns were
  played and which of the three stopped it.
- **The score reads the end outcome.** The score and the rule are not changed. With `D` = 0 the
  two outcomes are the same.
- **A dead end** is as before: the opposing side has a Pokémon to replace and nobody in the battle
  to send in. With the whole team in the battle it cannot happen, since a side with nobody left has
  lost. Without it, the cell stops there and says so.
- **A refused row** is recorded as refused, as in Stage 2, and is not played on.
- **Replacements.** In a table with `D` of 1 or more, the policy names every replacement in the
  cell, the one in its first turn included. With `D` = 0 they are the first listed, as in Stage 2.
- **Seeds.** The battle's random numbers and the policy's come from the table's seed. The same
  view, samples, options and seed give the same table.
- Anything that goes wrong in a play-forward makes `payoffTable` throw an `AdapterError`, as for a
  cell in Stage 2 (6.10).

**A policy** is a pure function. It is given the side to choose for, that side's request and legal
actions in the rebuilt battle, what the rebuilt battle holds of both teams, and a seed, and it
returns one legal action. The bounds on every candidate:

- It is the same function for both sides, and it is not told which side is the one looking ahead.
- It is given nothing from outside the rebuilt battle: not the agents' ids, not the real game.
  What it knows of the opposing team is that sample's sets.
- It plays no turn of its own: it rebuilds nothing and builds no table. It does not ask the
  calculator.
- It never Terastallizes, for either side.
- An action it names that the simulator refuses is a failure (6.10), not a reason to name another.

The candidates are at least the spike's two: `random-move`, a seeded draw among the legal moves,
and `strong-move`, the move with the highest base power times type effectiveness. Both send in the
first listed replacement, as the spike did. The builder may add others inside the bounds, for
example one that sometimes switches or that chooses its replacement; every candidate says what it
does at a forced switch. `payoff` exports the list of policies by name, as it does the scores and
the rules.

**Choosing the policy and the depths.** On the tuning seeds of 6.11, with the whole team in the
battle. The builder records every candidate policy and every depth that was tried, with its
numbers and the time a decision took, as Stage 2 did for the score and the rule. `D` is at least 2
and the smaller depth at least 1 and less than `D`. If the two nights of 6.12 do not hold `D` = 2,
the builder stops and asks the owner. Both depths and the policy are in a decision before the
reporting run of part 2 starts.

### 6.9 The agents

| Id | Package | It is | With |
| --- | --- | --- | --- |
| `look-ahead-switch-in` | `reasoning-agents` | rung 4 | `look-ahead`, and the replacement of 6.6 |
| `look-ahead-whole-team` | `reasoning-agents` | rung 5 | rung 4, and samples that hold the whole team (6.7) |
| `look-ahead-deep` | `reasoning-agents` | rung 6 | rung 5, and every table it builds played forward `D` turns by the chosen policy (6.8) |
| `look-ahead-deep-short` | `reasoning-agents` | not a rung | `look-ahead-deep` at the smaller depth |
| `look-ahead-deep-seen-only` | `reasoning-agents` | not a rung | `look-ahead-deep` at `D` without the Pokémon that have not appeared: rung 4 with depth |
| `oracle-look-ahead-deep` | `oracle-agents` | the ceiling of rung 6 | `look-ahead-deep` in every step but one: its samples are `K` copies of the true opposing team, whole |

- `K` = 8, `hp-and-fainted` and `half-and-half` for all six (section 5). Each is version `1` and
  holds everything that configures it in `AgentInfo.settings`: `K`, the score, the rule, and where
  they apply the depth, the policy and whether the whole team is sampled. The five player-view
  agents name the set table in `AgentInfo.datasets`.
- Each step of the chain is shown by a test to be one step: rung 5 given samples without the
  unseen Pokémon decides as rung 4, and rung 6 at `D` = 0 decides as rung 5 (test 13).
- In rung 6 the tables at a forced switch are played forward like any other.
- Each has an explained form, as in Stage 2. It holds what the agent decided from: the tables with
  both outcomes of every cell, the samples with the Pokémon that have not appeared marked as
  drawn, the value of each candidate at a forced switch, and where it took the first listed, why.
- Each has a **caught-up form** (6.13), and so do `look-ahead`, `oracle-look-ahead` and the nine
  variants of 6.5.
- What Stage 2's 6.9 says of all its agents holds for these: random numbers from the agent's game
  seed, memory only in the function `start` returns, the first listed action at a request that
  none of the above covers, and the `oracle` label for the oracle agent.

### 6.10 Failures

Stage 2's 6.10 stands, word for word, for the new pieces: a failure in the unseen species, the
rebuild at a forced switch, the replacement tables or the play-forward is thrown, reaches the arena
as the agent's throw and compromises the game. It is recorded under `calculator-error` with the
adapter's own reason as the detail.

- **Not failures**: a refused row; a belief that no set fits; a cell that stops at a dead end; a
  forced switch that is not covered (6.6). Each is a state that the explained form shows and a
  measurement counts.
- **Failures**: a policy naming an action the simulator refuses; a play-forward that does not come
  to one of its three stops; a species the set table lacks; a description `rebuild` cannot build
  at a covered forced switch.
- **In a continuation** (6.13) an agent's throw ends that continuation as compromised. It is
  counted, and it is neither a win nor a loss. A win chance with more than 5% of its continuations
  compromised is not given: the review prints the counts in its place.
- **A worker that dies** is not a failure of a game (6.3).

### 6.11 Seeds

Seeds are `seed4(base + i)` as before. Stage 3 adds four ranges; none overlaps another or a range
of Stage 2.

| Use | Battle seed | Team seeds |
| --- | --- | --- |
| Stage 3 tuning | `11_000_000 + k` | `12_000_000 + 2k`, `+ 1` |
| Part 1 reporting | `13_000_000 + k` | `14_000_000 + 2k`, `+ 1` |
| Part 2 reporting | `15_000_000 + k` | `16_000_000 + 2k`, `+ 1` |
| The measurements of 6.12 before a reporting run | `17_000_000 + k` | `18_000_000 + 2k`, `+ 1` |

- Part 3 plays no new game from a seed range: it reads the games of part 2's reporting run.
- **A continuation's seeds** (the battle's new seed and the two agents' new seeds) are a hash of
  the review's seed, the game's log hash, the side, the decision, the batch (6.14 names five), the
  continuation's number in its batch and what the seed is for. The row is not in the hash: in one
  batch the continuations of two rows at one decision have the same seeds, number by number. Two
  batches never share a seed.
- **Stage 2's ranges.** Its tuning and reporting seeds count as seen (section 2). The Stage 2 list
  can still be run on them, to reproduce decision 0046; no number of Stage 3 is reported on them.
- **The reporting seeds are for reporting**, as in Stage 2's 6.11, and the same record holds them:
  every run on them is numbered and written into a decision with its commit, its numbers and what
  changed since the run before. Each part has one reporting run. Before a second run on a part's
  seeds, for whatever reason, the builder asks the owner.

### 6.12 The suites

Every suite writes dated folders that are never overwritten, with oracle games apart from player
games, as before. Every suite that plays matches takes `--workers`.

**The measurements.** Each is run at full size once, before what depends on it is built, and
recorded in a decision. Each is also a test at a very small size.

| Measurement | What it plays | What it reports | Gate |
| --- | --- | --- | --- |
| **Unseen species** | At least 200 games between two `max-damage` agents; at every decision of one side, each opposing Pokémon that has not appeared | How often its true species has a weight above zero; the mean weight on the true species beside an even weight over the species still possible; both by how many have not appeared | Section 5: above zero in at least 99% of the cases, and the mean above the even weight. Under either the builder stops and asks |
| **Replacements** | At least 200 games of `look-ahead-switch-in` against `belief-max-damage` | The forced switches of rung 4 by what was done: chosen from tables, one candidate only, or not covered, by kind of request | A replacement chosen at fewer than two in three of the forced switches with more than one candidate: the builder stops and asks |
| **Play-forward failures** | At least 200 games between two `belief-max-damage` agents; at each ordinary move request and each covered forced switch of one side, the tables of rung 6 at `K` = 8 with the whole team drawn, for each candidate policy and depth | The decisions at which a table threw, by reason and message; how each cell stopped; the time a decision takes at each depth | Section 5: over at least 6,000 decisions, at most 5 throw, for the policy and depths that are chosen |

**The ladder** (`npm run bench:ladder`) gains two lists of matches beside Stage 2's, and an option
that names the list. Each list has its own reporting range (6.11); `--seeds tuning` plays a Stage 3
list on the Stage 3 tuning range. The first agent of a match is the one scored, every match has
200 pairs, and matches of one run play the same pairs.

*Part 1* (fifteen matches):

| Matches | Count |
| --- | ---: |
| `table-only` against `belief-max-damage` | 1 |
| Each two of `table-only`, `table-status`, `table-switch`, `table-tera`, `table-status-switch`, `table-status-tera`, `table-switch-tera` and `look-ahead` that differ in one kind of row | 12 |
| `table-only-mean` against `table-only`; `look-ahead-mean` against `look-ahead` | 2 |

*Part 2* (ten matches):

| Match | What it says |
| --- | --- |
| `look-ahead` against `belief-max-damage` | Stage 2's largest step, played again on seeds nothing was tuned on |
| `look-ahead-switch-in` against `look-ahead` | Rung 4: the replacement |
| `look-ahead-whole-team` against `look-ahead-switch-in` | Rung 5: the whole team, at one turn |
| `look-ahead-deep` against `look-ahead-whole-team` | Rung 6: depth, with the whole team |
| `look-ahead-deep` against `look-ahead` | **The hard floor** |
| `look-ahead-deep-seen-only` against `look-ahead-switch-in` | Depth, without the whole team |
| `look-ahead-deep` against `look-ahead-deep-seen-only` | The whole team, at depth |
| `look-ahead-deep-short` against `look-ahead-whole-team` | The smaller depth |
| `oracle-look-ahead-deep` against `look-ahead-whole-team` | The ceiling, against rung 6's own two opponents |
| `oracle-look-ahead-deep` against `look-ahead` | |

- **The nights.** Part 1's fifteen matches fit one night. Seven of part 2's matches have a deep
  agent and one of them has two, and every agent from rung 4 up costs more than `look-ahead` (4.2).
  The builder measures a match of each kind on the built runner before `D` is fixed (6.8) and
  records what the ten come to. Part 2's list is played in the order of the table, so the rungs
  and the hard floor are written first, and its run may be stopped after a match and go on for a
  second night (6.4). The numbers of pairs are not lowered and the list is not cut without asking
  the owner: if two nights do not hold it at `D` = 2, the builder stops and asks.
- `--pairs` and `--matches` are as in Stage 2: a smaller number or a subset, for a quick look that
  is never a reported result. On the reporting seeds the suite refuses any setting of an agent
  other than the recorded one, as it does today.
- **What is written** is as in Stage 2, by 6.4: for each match its games, its `pairStatistics`, its
  compromised games by reason and by detail, and whether it is reportable.
- **The comparisons** in the summary, from the reportable matches. For part 1: each of the fifteen
  with whether its interval lies above 0.5, below it, or holds it; the four numbers of each kind
  of row side by side; and the words "a bundle" beside the bare table. For part 2: for each of
  rungs 4, 5 and 6 whether it beats the rung below; the hard floor; depth with and without the
  whole team, and the whole team with and without depth, side by side; the two depths side by
  side; and `look-ahead-deep` beside `oracle-look-ahead-deep` against each of their two opponents.
  Two numbers side by side are not a tested difference, and the summary says so where it prints
  them.
- A hard floor that is not met, a rung that does not beat the rung below and a match that is not
  reportable are printed and do not make the suite fail.

**The review measurement** is part 3's reporting run (6.14).

### 6.13 Playing the rest of a game again

A **decision point** is a moment at which the battle waits for a choice from one side or from
both. A decision of a side is at one decision point.

**In `arena`.** A new function is given a game record, a side and one of that side's decisions,
the two agents, a new seed for each agent and, when the caller wants them, a new battle seed and
the action that side takes at that decision. It:

1. creates the battle from the record's format, seed and teams and submits the record's choices of
   every decision point before that decision's, handing no agent anything. **No choice of that
   decision point itself is submitted, for either side**: where the other side also chooses there,
   it chooses again. A choice the simulator does not take as the record says makes the function
   throw;
2. gives the battle the new battle seed (`reseed`) when there is one. Without one the battle goes
   on with the random numbers it has, which is for tests; the review always gives one;
3. catches each agent up: the agent is given the game's start, with its new seed, and the
   observations its side had before that decision point, and decides nothing;
4. plays on as `playGame` plays, the given action taking the place of that side's first choice
   when there is one, and returns how the game ended: the winner, a tie, or compromised with the
   reason.

It writes nothing and returns no record. It hands a player-view agent player observations and an
oracle agent oracle observations, built as `playGame` builds them, and nothing else. The record it
is given is ground truth, and nothing of it reaches an agent but those observations.

**The caught-up form.** An agent that builds a table has, beside its explained form, a function
that takes the game's start and the observations so far, feeds them to its view and returns the
deciding function, without building a table and without drawing a random number. For an agent
that has none, the arena's function calls the agent on each past observation and throws the
answers away. That is right for an agent whose decisions are cheap, and it leaves the agent's
random numbers further along, which changes no win chance: the seed is new either way. A caught-up
form is not part of `PlayerAgent` or `OracleAgent`; it is passed beside the agent.

- A view depends on the observations alone, so the view a caught-up agent decides from is the view
  the playing agent had (test 17).
- A caught-up agent's random numbers start from its new seed. It does not continue the playing
  agent's.
- What a continuation plays is not a game record and is never written among game records.

**The win chance** between the record's two agents at a decision is the mean score of the reviewed
side over a fixed number of continuations from it, a win counting 1, a tie a half and a loss 0, as
in a pair's score. Because of step 1 it is the same thing for either side of a game: the opponent's
choice at that decision point is never held to what the record has.

**The intervals** are computed by the review, under `bench/`; the arena's own bootstrap is inside
`pairStatistics` and is not changed. Each is a 95% percentile bootstrap of 10,000 resamples from a
fixed seed, as there:

- of a win chance: the continuations are resampled;
- of the difference between two rows at one decision: the two rows have the same seeds, number by
  number (6.11), so the differences, number by number, are resampled;
- of the difference between two decisions, or between two shares of 6.14: each side is resampled
  on its own.

### 6.14 The review

`npm run review -- --games <file> --game <n> --side <p1|p2>` writes one JSON document and prints a
summary of it. It takes `--workers`, a seed, the numbers below and `--flags-only`.

**It starts as the inspect command does.** It makes both agents from the record's own settings and
set table, plays the game again with the reviewed side in its explained form, and checks the
events, the result and the log hash against the record. If they differ, if the record names an
agent, a version or a table it does not have, or if the game was compromised, it exits non-zero
and writes nothing.

**The flags**, at each decision of the reviewed side. Each says what it was computed from.

- **Forecast.** At a decision where the agent built a table for an ordinary move request: take the
  row it played and, in each sample, the column of what the opponent then did. The flag is raised
  when no sample has that column (the reply was not in the table: a move outside every sampled
  set, a Terastallization, a switch to a Pokémon the samples did not hold); or when who fainted in
  that turn is not what any of those cells' first-turn outcomes says; or when the score of the
  true position after the turn is outside the range of those cells' first-turn scores by more than
  a margin. The true score is computed over the Pokémon the cells hold and no others: up to rung 4
  the opposing Pokémon that have appeared, from rung 5 on the whole team. The builder fixes the
  margin on games of the Stage 3 tuning seeds and records it before part 2's reporting run. The
  three forms are printed apart.
- **Beliefs.** For each opposing Pokémon that has appeared: the weight the agent's beliefs gave its
  true set was under 0.05, or the belief was marked as not fitting. From rung 5 on, also: a true
  species that has not appeared had no weight. The true set and species are printed, marked as
  ground truth.
- **The oracle twin.** For `look-ahead` and `look-ahead-deep`: the twin (`oracle-look-ahead`,
  `oracle-look-ahead-deep`), caught up from the same observations and given the true team and the
  seed the reviewed agent would have, picks another row. Printed with it: the values the twin's
  table gives its own row and the played row, and whether the reviewed agent itself, deciding
  again at that decision from another seed, picks another row. The second is the measure of how
  often a row changes with the dice alone. For an agent without a twin the review says it has
  none.

**The other game of the pair**: who won it, read from the same file. A fact, printed as one.

**The win chance**, at each decision of the reviewed side with more than one legal action, and at
its first decision in any case:

1. **First pass** (batch 1): 30 continuations at each (at least 20).
2. **The largest falls**: the two largest drops of the first pass, from one such decision to the
   next or from the last one to the game's result. At both ends of each, 150 continuations of a
   new batch (batch 2; at least 100). The first pass only chooses where to look; a fall's numbers
   are those of batch 2. The game's result is an end with no continuations: it is 1, a half or 0,
   and the interval of that fall is the interval of the win chance at the last decision, less the
   result. A fall is **named** when the interval of its difference lies above zero.
3. **At a named fall**, continuations in which the reviewed side takes a given row at the earlier
   decision and both agents then play on.
   - **The twin's row.** Where the reviewed agent has a twin, the twin decides at that decision 16
     times from 16 seeds of the review (at least 8), and so does the reviewed agent. The twin's
     row is the row the twin picks most often, the first listed on a tie.
   - **Choosing a row to test** (batch 3): 16 continuations (at least 8) for every legal action
     that is neither the played row nor the twin's row. The best of them is the **other row**.
   - **Measuring** (batch 4): 100 continuations each (at least 100) for the played row, the twin's
     row where it differs from the played row, and the other row. These three are compared number
     by number on the same seeds, and none of those seeds was used to choose the other row.
4. **The kind.**
   - **Not knowing**: the twin's row is above the played row in batch 4, the interval of the
     difference lying above zero; and the twin picks that row more often than the reviewed agent
     does, the interval of the difference of the two shares lying above zero. Without the second
     condition a row that the agent's own dice would also have found would be counted as
     knowledge.
   - **The choice**: otherwise, the twin's row or the other row is above the played row in batch
     4, the interval of the difference lying above zero.
   - **The turn**: otherwise.

   Printed with the kind are the two parts of the fall: from the decision to the played row, and
   from the played row to the next decision.

- The numbers can be raised, and lowered to the least given, by options. They are in the document.
- `--flags-only` does no continuation.
- **The same review twice gives the same document**, with any number of workers. The document
  holds no time.
- Everything read from ground truth is under a key that says so, and is marked in the printed
  summary. The review hands no agent anything: agents get observations from the arena's functions.
- The agent's own value of the row it played, from its table, may be printed beside the win
  chance, marked as the agent's own.
- It works for every agent the ladder plays. Flags that need a table are given for agents that
  build one.

What the printed summary looks like. This is an example of the layout, and every number in it is
invented:

```
game 137, look-ahead (p1) against belief-max-damage: lost in 31 turns
the other game of the pair: look-ahead (p2) won
 d  turn  played        win chance           flags
 1    1   move 2        0.57 [0.38, 0.73]
 2    2   move 2        0.60 [0.42, 0.77]    forecast: reply not in the table
 9    9   switch 4      0.53 [0.35, 0.70]    beliefs: true set of the opposing active had weight 0.00 (ground truth)
10   10   move 1        0.23 [0.10, 0.40]
fall 1, decision 9 to 10: 0.55 [0.47, 0.63] to 0.21 [0.15, 0.28], named
  played    switch 4    0.31 [0.22, 0.40]
  twin      move 3      0.52 [0.42, 0.62]    above the played row by 0.21 [0.08, 0.34] (oracle)
  kind: not knowing
fall 2, decision 17 to 18: not named, the interval of the difference holds zero
```

**The review measurement** (`npm run bench:review`) is part 3's reporting run. It reads the game
files of part 2's reporting run and has three parts, each on a sample fixed before anything is
looked at:

| Part | Sample | Reports |
| --- | --- | --- |
| **Flags, for the top rung** | The first 100 games in order of pair that `look-ahead-deep` lost to `look-ahead`, or all of them if there are fewer | How often each flag is raised, each of the three forms of the forecast flag apart; the oracle-twin flag beside how often the agent differs from itself |
| **Falls, for rung 3** | The first games in order of pair that `look-ahead` lost to `belief-max-damage`, reviewed in full at the numbers above. At least 12; the builder sets the number so that the run fits the night and records it | How many falls were named; of those, how many of each kind, as counts; the two parts of each |
| **The win chance against the record** | The first 200 games of `look-ahead` against `belief-max-damage`, won or lost; in each, one decision drawn from the review's seed; 30 continuations at it | The positions in five groups by win chance, each with its mean win chance and the share of the recorded games won from there; the two means over all 200, with the interval of their difference |

- **Why the falls are rung 3's.** A full review of one `look-ahead-deep` game is four hours or
  more (4.4). The command reviews such a game when the owner asks; the measurement cannot review
  enough of them in a night to count kinds. Section 11 lists this.
- If the night does not hold 12 games in the second part, the builder stops and asks the owner.
- If the interval of the difference in the third part does not hold zero, the builder stops and
  asks the owner: the continuations are then not playing the game the record played.
- The run is recorded in a decision, with every number above and the time it took.

### 6.15 Looking inside a decision

The inspect command of Stage 2 reads a match's file (6.4) and works for every agent of 6.5 and 6.9.
Its document holds what the explained form returned (6.9). Its check is unchanged. The two things
Stage 2 left open about it are in section 8.

## 7. Tests that Stage 3 must pass

Tests follow the Stage 0 tiers, and a test that takes more than about two seconds locally gets an
explicit timeout. Sample sizes are the builder's and are recorded, except where a number is given
here. A floor given here is checked at full-tier sizes. Where a test says "the builder stops and
asks the owner", the stage does not go on past that point without an answer.

1. **Boundary.** The import table is unchanged. The test that pins the exports of `payoff` has the
   new names of 6.6 and 6.8 and fails when another is added. The names `payoff` may take from
   `sim-adapter` are the list of 6.1, and its tests show that `snapshot`, `restore`, `create`,
   `reseed` and `generateTeam` are findings there, and that `payoff` importing `calc-adapter` is
   one.
2. **Workers give the same records.** One match, with a faulty agent that compromises some of its
   games, is played by one `playMatch` call and by 1, 2 and 3 workers, with a number of pairs that
   3 does not divide. The records are equal, and so are the statistics. `playMatch` with a first
   pair number records that number and changes nothing else in a record. A worker made to die
   makes the suite exit non-zero with no file for that match.
3. **A stopped run.** A run of a small list is stopped after its first match and resumed; its game
   files and its summary are equal, byte for byte, to those of the same run without a stop. A
   resume is refused, each in a named test, for another commit, salt, seed range, list, number of
   pairs or setting, for another version of Node or of a package, for a tree that is not clean,
   and for a run that has its summary. A match's
   file is never left half written: a test stops the write and finds no file.
4. **Stage 2's ladder holds.** At a small number of pairs, with the salt of reporting run 1, the
   Stage 2 list gives games whose log hashes were pinned at `121060d`, before the suite was
   changed, with 1 worker and with 3.
5. **The variants.** For a named position, each variant's rows are `look-ahead`'s rows less the
   kinds it leaves out, and its columns are `look-ahead`'s. The shared deciding function with all
   three kinds and `half-and-half` plays `look-ahead`'s pinned game. A position where a variant
   keeps one row, and one where it keeps none, do what 6.5 says. The ten ids are all different and
   every match of part 1's list has two of them or `belief-max-damage`.
6. **What a replacement request is.** The decision of 6.6 lists the kinds. For each covered kind, a
   named position is rebuilt and waits for that replacement; for each kind not covered, `rebuild`
   throws and the function of 6.6 says "not covered". A named position where one sample traps the
   candidate has its switch rows refused in that sample and not in the others, and a candidate
   that faints coming in has that outcome's score in every row. A candidate's value equals the
   highest value the new function gives for its table. The replacement measurement (6.12) is run
   at full size before rung 4's matches and recorded, with its gate; at a very small size it is a
   test that the command counts a request that is not covered, made on purpose.
7. **Rebuild fidelity at a forced switch.** As Stage 2's test 7, at covered forced switches: the
   rebuilt battle is given the real battle's random-number state, the same replacement is sent in
   and the same pair of choices is submitted for the turn that follows. The log is identical in at
   least 95% of the positions from ground truth, and in at least 85% from a player's view with the
   true sets. Every difference is grouped by its first differing line, and the groups are recorded.
   If a floor is missed, the builder stops and asks the owner.
8. **The unseen species, by hand.** On a small hand-made table: the weights are the sums of the
   counts, without the species seen, and sum to 1; a draw holds no species twice and none that was
   seen; the same seed gives the same draw; the sets drawn for the Pokémon that have appeared are
   those `sampleSets` gives.
9. **Rebuild fidelity with the whole team.** As Stage 2's test 7 from a player's view, with the
   true sets of the whole opposing team, over all positions, those where a choice brings in a
   Pokémon that has not appeared included. The turn as that side's stream shows it is identical in
   at least 85% of the positions; the number for the positions Stage 2 left out is reported apart.
   A description whose count and list disagree throws. Under the floor, the builder stops and asks.
10. **The unseen measurement** is run at full size before rung 5 is built and recorded, with its
    gate (6.12). At a small size it is a test that every case where the true species has no weight
    is listed by species.
11. **The play-forward.** For a named position and each policy of the list: a cell's two outcomes
    equal what the test gets when it rebuilds, plays the turn and plays on with the policy itself
    from the same seed; with `D` = 0 the table equals Stage 2's table for the same inputs; the same
    inputs give the same table; the table equals its own JSON copy. Named positions stop for each
    of the three reasons. A policy made to name a refused action makes `payoffTable` throw an
    `AdapterError`.
12. **The policy is blind.** Each policy is called with the two sides exchanged in a mirrored
    position and names the mirrored action. Its parameters are those of 6.8 and hold no agent id.
    In a named position where the opposing sample differs from the true opposing team, the opposing
    side's action is the one the policy names from the sample.
13. **One step at a time.** The deciding code of each rung is compared with the rung below it
    decision by decision, both given the same view, the same samples and the same seed, as Stage
    2's test 13 compared deciding code. Whole games are not compared: once rung 4 has chosen a
    replacement its random numbers are no longer `look-ahead`'s. Over the decisions of a sample of
    games: `look-ahead-switch-in` decides as `look-ahead` at every request that is not a covered
    forced switch; `look-ahead-whole-team`, given samples without the unseen Pokémon, decides as
    `look-ahead-switch-in`; `look-ahead-deep` at `D` = 0 decides as `look-ahead-whole-team`;
    `oracle-look-ahead-deep`, given the samples `look-ahead-deep` was given, decides as it. `K`,
    the score and the rule in the settings of rungs 3 to 6 are equal.
14. **The play-forward failure measurement** is run at full size before rung 6 is built and
    recorded, with its gate (6.12). At a very small size it is a test that the command runs and
    counts a failure caused on purpose.
15. **The agents play.** Each agent of 6.5 and 6.9 plays seeded games in the arena at a small size
    with no compromised game, and each record replays. One instance that has played another game
    plays a game as a fresh one does. A sample of games is played twice with equal records, and
    one game's log hash for each agent is pinned. A game with `oracle-look-ahead-deep` is labelled
    `oracle` and is refused in `player/`. A named test for each failure of 6.10 shows the game
    compromised with its reason and detail.
16. **Stage 2's agents play as they did.** The log hashes pinned for `max-damage`,
    `belief-max-damage`, `look-ahead` and `oracle-look-ahead` are unchanged. A test of Stage 2 is
    changed only where it asserts that something this document adds is refused: a description at a
    forced switch (Stage 2's test 8), an option of `payoffTable` such as a depth, the pinned list
    of `payoff`'s exports. Each such change is listed in the decision that records the addition.
17. **Caught up.** For each agent with a caught-up form, at every decision of a sample of games:
    the view of the caught-up form equals the view the explained form reports there; the caught-up
    form given the same seed and observations twice decides the same; and catching up builds no
    table and draws no random number. The fallback of 6.13 is shown to hand the agent every past
    observation once, in order.
18. **The rest of a game.** The arena's function, given no battle seed and agents that repeat the
    record's choices, ends as the record ends, from a decision of either side. Given the same
    seeds twice it ends the same way; two different seeds give, over a sample, more than one
    ending. At a decision point where both sides choose, neither recorded choice is submitted,
    whichever side is named: a named test shows the other side being asked. A record with one
    choice changed makes it throw. A faulty agent makes it return compromised. It writes nothing.
19. **The review is the same twice.** On a game of a small run, with small numbers and 1 worker and
    3: the two documents are equal, and hold no time. On a record with one choice changed, and on a
    compromised game, the command exits non-zero and writes nothing. Asked for numbers under the
    least of 6.14 it refuses.
20. **The review names only what it measured.** On made-up results fed to the review's own
    arithmetic: a fall whose interval holds zero is not named and has no kind; a kind is "not
    knowing" or "the choice" only with an interval above zero from batch 4; a better twin's row
    that the reviewed agent picks as often as the twin is "the choice" and not "not knowing"; no
    two batches share a seed, and two rows of one batch share theirs; every win chance in the
    document has its interval and its count; a win chance with more than 5% of its continuations
    compromised is not given.
21. **The review keeps truth apart.** Every value in the document that came from ground truth is
    under a key that says so, and a test walks the document to check it against the true sets of
    the game. In a continuation an agent that writes down what it is handed gets the game's start
    and the observations of its kind and nothing else, and a player-view agent's hold no truth.
    For an agent without a twin the document says so and raises no twin flag.
22. **The ladder suite.** At a very small size each Stage 3 list writes its folders. The seed
    ranges of 6.11 do not overlap each other or Stage 2's, and each list plays on its own. The
    lists are exactly those of 6.12, and the summary holds the comparisons of 6.12, the words "a
    bundle" for the bare table, and no mean for a match made to have more than 5% of its pairs
    incomplete. On the reporting seeds a changed setting is refused.
23. **Inspect.** On a game of each agent of 6.5 and 6.9 from a small run, the command writes its
    document; at a forced switch of rung 4 it holds the candidates and their values.
24. **Earlier stages hold.** `npm run repro` passes, and the full tier passes in CI on Windows and
    Linux.
25. **Part 1's reporting run.** The fifteen matches on part 1's reporting seeds, from a clean tree;
    a decision records every line, the time and the workers.
26. **Part 2's reporting run.** The ten matches on part 2's reporting seeds, from a clean tree,
    with the policy and the depths of the decision made before it; a decision records every line,
    the time, and the comparisons. The hard floor of section 5, point 4, is met, or the builder
    stops and asks the owner.
27. **Part 3's reporting run.** The review measurement of 6.14 on the games of test 26; a decision
    records its numbers and its time.

How the goals of section 2 are met:

| Goal | Met by | Tests |
| --- | --- | --- |
| 1. The parts of rung 3 have measured scores | 6.5, 6.12 | 5, 22, 25 |
| 2. A chosen replacement, and a count where it is not chosen | 6.6, 6.12 | 6, 7, 13 |
| 3. Beliefs about the Pokémon that have not appeared, scored against truth | 6.7, 6.12 | 8, 10 |
| 4. A rebuilt battle with a whole team, and one at a forced switch | 6.6, 6.7 | 6, 7, 9 |
| 5. A cell played forward by a fixed policy for a fixed number of turns | 6.8 | 11, 12 |
| 6. Rungs 4 to 6 and the oracle, each measured against the rung below | 6.9, 6.11, 6.12 | 13, 15, 22, 26 |
| 7. Workers give one process's records; a run goes on after a stop | 6.3, 6.4 | 2, 3, 4 |
| 8. A command that reviews a game, and its measurement | 6.13, 6.14 | 17 to 21, 27 |
| 9. Failures compromise the game and are counted; the rate is measured first | 6.10, 6.12 | 11, 14, 15 |

What guards each anti-goal:

| Anti-goal | Guard |
| --- | --- |
| A record depends on the workers or on the machine's speed | Tests 2 and 4. No clock is read under `packages/`; held by review |
| A resumed run differs, or goes on with another commit, salt or setting | Test 3 |
| A variant differs in more than its name says | Test 5: one deciding function, and its rows checked against `look-ahead`'s |
| A rung adds two things, or `K`, the score or the rule change | Test 13 |
| A rung reported without the rung below | Test 22: the lists and the comparisons are fixed |
| The floor's depth chosen after a reporting result | Test 26 names the decision made before the run; the order is held by review and by the record of 6.11 |
| The policy knows its opponent, or the opposing side acts on more than its sample | Test 12 |
| The review states a cause it did not measure, or a win chance without its interval | Test 20 |
| Truth reaches an agent, or is printed unmarked | Test 21; the continuation function's parameters; test 1 for the packages |
| A Stage 2 agent plays differently | Tests 4 and 16 |
| A number on seeds something was tuned on | Test 22 for the ranges; the use of the reporting seeds is held by review and by the record of 6.11 |

## 8. Stage 2 leftovers

From `docs/STAGE2_SPEC.md`, section 11, and `docs/ARCHITECTURE.md`, section 7, "Left open".

- **Taken up.** Rung 3 is a bundle (part 1, as far as 4.3 says it can be separated). Who comes in
  is not chosen (rung 4). The opponent's unseen Pokémon are not in the look-ahead (rung 5). One
  turn (rung 6). The ladder holds its results in memory to the end (6.4).
- **Answered by Stage 2 itself.** "Rung 2 may not beat rung 1": it did, at 0.5195 (decision 0046).
- **Taken up in passing.** `inspect` does not check the shape of a game record: the review reads
  the same files, so one check of a record's shape is written and both commands use it. A line
  that fails it is named in the message.
- **Stand as they are.** The opponent's Terastallization is not modelled. A rebuilt position is not
  the real one, and now there are more of them in a decision. The weights are per species, and
  that now covers which species a team holds as well. The `payoff` package is trusted, and does
  more. The reporting seeds are protected by a record. `calculator-error` is a wider label than its
  name. 200 pairs. One format. `inspect --out` refuses an existing file and is not changed. The
  leftovers of Stage 1 that Stage 2 let stand (its section 8) still stand.
- **Deferred to Stage 4.** Inference, other formats and the teams question of decision 0026
  (section 5, point 2).

Stage 3 starts from `stage2/ladder` as it is when pull requests #32 to #35 are merged. Nothing else
has to be done first.

## 9. Documentation

Brought up to date in the same pull requests as the code they describe:

- `docs/ARCHITECTURE.md`: the changes of 6.2, workers and the run folder, the new agents, and a
  section on what Stage 3 built, with each goal and its test.
- `docs/INFORMATION_BOUNDARIES.md`: what `payoff` may now reach; what a policy may read; that the
  opposing side of a play-forward knows its sample and nothing true; what the review reads from
  ground truth and how it is kept from agents; the new seed ranges; which Stage 3 rules a program
  enforces and which rest on review.
- `docs/REPRODUCING.md`: the new commands and options, what each proves and what it takes to run;
  how a run is resumed; how the lines of decision 0046 are reproduced with the new folders.
- `README.md`: the current stage and what BattleLens is not. It still submits no choice to a real
  battle.
- One decision for this specification (0047); one for each choice this document leaves to the
  builder; one for each find-out, measurement and reporting run that sections 6 and 7 say is
  recorded.

## 10. Left to the builder

- The division into waves, within this order: workers, the run folder and their timing; part 1 and
  its reporting run; the replacement and rung 4; the unseen species, the whole team and rung 5;
  the play-forward, its measurement, the policy and the depths, rung 6 and the oracle; part 2's
  reporting run; the continuation function, the caught-up forms and the review; part 3's reporting
  run. A part's reporting run is made when the part is done, and the stage can stop after any part
  (section 5, point 1).
- The exact text of types, the file layout, the names of functions, options and files, and of any
  new error reason.
- How a worker is started and how pairs are handed out; the layout of a run's folder.
- Which kinds of request the rebuild covers beyond a replacement after a faint (6.6).
- What a description needs at a forced switch, and what stands in for what a player cannot count
  there, each recorded as in Stage 2.
- Whether a species seen rules out its other forms as unseen species, recorded with the unseen
  measurement.
- **The policy and the two depths** (6.8), on the tuning seeds, with every candidate recorded.
- The margin of the forecast flag (6.14), fixed before the review measurement.
- How many games the second part of the review measurement holds, from 12 up.
- Sample sizes and seeds of tests.

## 11. Known gaps

- **The bare table is a bundle.** Part 1 does not say how much of it is the simulator in place of
  the calculator, how much the opponent's replies, how much the score.
- **A chain has one order.** Rungs 4, 5 and 6 are measured in the order they were added. Depth and
  the whole team are also read each without the other; the replacement is not.
- **The policy is simple, and one.** What lies beyond the first turn is what `D` turns of simple
  play give. A policy that asks the calculator was not tried, and a tree search is not built. If
  rung 6 does not beat rung 3, Stage 3 will not say whether depth or this policy is the reason.
- **The opposing side of a play-forward knows the looking side's team** as the rebuilt battle
  holds it. A real opponent does not.
- **The unseen Pokémon are drawn one by one.** The weights ignore which species the generator puts
  together, and a drawn team may be one the generator never makes.
- **The opponent never Terastallizes** in a rebuilt battle, and the policy never does for either
  side.
- **A forced switch that is not covered** takes the first listed. The replacement measurement says
  how often.
- **"The turn" is what is left over.** It holds the dice, the opponent's reply and every better
  row the review did not have the continuations to show. At 100 continuations a row has to be
  about 0.14 better in win chance to be named.
- **A review makes several comparisons**, each at 95%. Some named falls are noise.
- **The win chance is between the two agents of the record.** It says nothing about a better
  opponent, and nothing about the position apart from them.
- **The oracle-twin flag is one decision from one seed.** The review prints whether the agent
  differs from itself beside it and does not test the difference. Only at a named fall do the
  twin and the agent each decide 16 times.
- **"Not knowing" is knowing the sets and the team, as the oracle twin does.** It is not knowing
  what the opponent will do.
- **The kinds of fall are counted for rung 3**, on a dozen games or so. For the top rung the
  measurement gives the flags only; a full review of one of its games is four hours or more.
- **Part 2's run may not fit one night.** The arithmetic of 4.2 is not a measurement, and the run
  is allowed a second night.
- **The gain of 16 workers is about eight times, on one machine, measured once.** Why six runs at
  once were far slower in Stage 2 is not explained.
- **200 pairs** leave an interval about 0.05 wide on each side near 0.5. A step smaller than that
  is reported as not resolved, in part 1 and in part 2.
- **Three reporting ranges are protected by a record, not by a program**, as in Stage 2.
- **One format.** Nothing here is a statement about any format but `gen9randombattle`.
