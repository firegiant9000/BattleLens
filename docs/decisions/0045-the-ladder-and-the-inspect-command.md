# 0045. The ladder and the inspect command

Date: 2026-12-10. Status: accepted.

## Context

Wave 10 of the implementation plan for Stage 2 (branch `stage2/ladder`) wrote the ladder suite of spec 6.12 and the
inspect command of spec 6.13. This record gives what the complete ladder suite is now, what it writes and where, and
how the inspect command repeats a game and checks the repeat. The numbers the ladder will produce come from the
reporting runs, decision 0046 onward.

## Decision

### The ladder

1. **The eleven matches** (`LADDER` in `bench/suites/ladder/suite.ts`, in spec 6.12's order), as agent against opponent:
   - 1,000 pairs each: `max-damage` against `moves-first` and against `oracle-max-damage`; `belief-max-damage` against
     `max-damage`, `moves-first` and `oracle-max-damage`;
   - 200 pairs each: `look-ahead` and `oracle-look-ahead`, each against `belief-max-damage`, `moves-first` and
     `oracle-max-damage`.
   `--pairs` sets the number for every match, `--matches agent:opponent[,...]` names a subset (an unknown name is a bad
   argument), and a match with more than 5% of its pairs incomplete, by a faulty agent, is not reportable: its summary
   and printed line hold no mean and no interval. The agents are made by `ladderAgents(table, settings)`; both look-ahead
   agents take the same settings, the committed defaults of decision 0044 when none are given, and a reporting-seeds
   run refuses others.
2. **What is written where.** A match with an oracle agent on either side is labelled `oracle`, the others `player`.
   Each label that has a match gets `<results-dir>/<label>/<UTC stamp>-ladder-<seeds>/` with `manifest.json` (which
   holds the salt, the look-ahead settings as `lookAhead` and the set table's id), `games.jsonl` (one record a game, as
   in Stage 1) and `summary.json`. A folder that exists is never written into.
3. **The comparisons** (`comparisonsOf`). Each is `{ agent, opponent, reportable, mean, interval, beats }`: a match not
   played in the run gives nulls, a match not reportable gives `reportable: false` and no mean and no interval, and
   `beats` means the whole interval is above 0.5. `summary.json` holds `{ seeds, matches, comparisons }`:
   - `player/summary.json`: `PlayerComparisons`, the three rungs (`max-damage:moves-first`,
     `belief-max-damage:max-damage`, `look-ahead:belief-max-damage`) and the hard floor (`look-ahead:moves-first`);
   - `oracle/summary.json`: `OracleComparisons`, each of the three rungs against `oracle-max-damage`, and
     `look-ahead` beside `oracle-look-ahead` against each of `belief-max-damage`, `moves-first` and
     `oracle-max-damage`.
   One line a comparison is printed after the match lines. A hard floor that is not met, a rung that does not beat the
   one below and a match that is not reportable are printed, not failures: the exit code is unchanged (0 when it ran,
   1 when it could not, 2 bad arguments).
4. **The owner's ruling of 2026-12-10.** The reporting runs keep `K` = 8 without decision 0043's 25% margin. A night's
   run, six look-ahead matches and the rest, was estimated at 10.6 hours when run alone (decision 0044, item 6) and
   would be 13.2 with the margin, which is more than the 12 hours a night allows.

### The inspect command

5. **How the game is repeated.** `npm run inspect -- --games <games.jsonl> --game <n> --side <p1|p2> --decision <d>
   [--out <file>]` (`bench/suites/inspect/`) reads line `<n>` of the file (counted from 0) and calls `inspect`, which
   plays the recorded game again with `playGame` from the record's format, seed, teams, agent seeds, pair and
   provenance.
   - The inspected side is the agent the record names, in its explained form: a registry in `inspect.ts` maps `id` to
     `maxDamageExplained`, `beliefMaxDamageExplained(table)`, `lookAheadExplained(table, settings)` or
     `oracleLookAheadExplained(settings)`. It is made from `record.agents[side].settings` and the table that
     `datasets[0]` names, found through the `tables` function the caller passes in (the command loads the committed
     table); never from today's defaults. The registry checks both `id` and `version` against the explained form's
     `info`, and also the kind, the settings and the datasets, so a record the command cannot reproduce is refused.
   - The inspected side is wrapped: the wrapper keeps the observation, its own copy of the `PlayerView` and the
     explanation of the `d`-th call of the agent, counted from 1; a call asked again after a refusal counts.
   - The other side repeats that side's recorded choices in order, every event of that side (accepted, refused or
     failed alike), and throws when it has none left. It is a player agent even when the recorded side was an oracle.
   - The agent is handed observations by the arena and nothing else: it sees no record, no team and no battle seed.
     The record is ground truth and is read only by `inspect`, which is under `bench/`.
6. **The check.** The new game's `events` and `result` (deeply), `logHash` and `compromised` must equal the record's; for `compromised` that is null or not, `reason`, `side` and `detail` (the `message` is not compared, since the other side of the replay is another agent). A difference is an
   `InspectError` that names which; so is a record naming an agent, a version or a set table the command does not
   have, and a side that made fewer than `d` decisions. The command then exits 1 and writes nothing: the document is
   written to `--out` or standard output only after `inspect` has returned. A record whose agent does not decide the
   same way twice is caught by the same check.
7. **What the document holds** (`InspectDocument`): the game's format, seed and pair; the side; the decision; the
   record's entry for the agent; whether the agent is an oracle agent; the observation it was handed (for an oracle
   agent this holds ground truth; it is kept as handed in the replay, and its simulator `|t:|` lines are the replay's clock, not the recorded game's, so they differ between replays, which `logHash` leaves out); the `PlayerView`; the action; `firstListed`, true when the action is the first listed
   (spec 6.9); and the explanation. The explanation is what the explained form returned: for `max-damage` and
   `belief-max-damage` the damage of each move and, for the second, the belief; for the two look-ahead agents the
   beliefs or the true sets, the samples, the payoff table, its scores and the row chosen.
8. **The explanation is JSON.** `jsonSafe` turns a `Map` into an array of `[key, value]` pairs and a `Set` into an
   array; `undefined`, a function, a number that is not finite and a class instance are an `InspectError` naming
   the path, so no field is dropped silently. The four explained forms return plain JSON today.

## What this does not show

- A recorded oracle opponent's choices are repeated by a player agent. If the player's list of legal actions leaves out
  one the oracle was offered, the replay differs from the record and is refused rather than repaired.
- The command works on a record from a ladder or baseline run; a record of another agent is refused.

## Consequences

- Any new agent that should be inspectable adds a row to the registry in `bench/suites/inspect/inspect.ts`.
- Writing `--out`: an existing file is refused (exit 2) before anything is played, and the document is written with the exclusive-create flag, so a file that appeared during the replay is refused too (exit 2) and never replaced; any other failed write removes the partial file.
- A change to an agent's behaviour changes its `version`, so older records are refused, not misread.
