# 0023. The oracle interface and the calculator rule

Date: 2026-12-04. Status: accepted.

## Context

The sixth wave of the Stage 1 implementation plan (tasks S1-19 to S1-22) lets an agent see ground truth, adds
the first such agent, and shows that a calculator refusal compromises a real game. This record says
what the wave built, what it decided where `docs/STAGE1_SPEC.md` sections 6.1, 6.4 and 6.7 left the
choice to the builder, what is held by code and what only by review, and what is still open.

## Decision

1. **The oracle interface** (`packages/arena/src/oracle.ts`). `OracleObservation` has `format`,
   `side`, `request`, `legalActions` (view `'omniscient'`), `newLines` and `truth` (a
   `BattleTruth`). It has no `refused` field. `OracleAgent` has `kind: 'oracle'`, `info` and
   `start(game)`, which returns a function from an observation to an action. `Agent` is
   `PlayerAgent | OracleAgent`. All four are exported from the package index with
   `oracleObservation`.
2. **How the observation is built** (`observe.ts`). `oracleObservation(battle, format, side,
   stream)` follows the same stream rule as `playerObservation` through a shared helper
   (`newLinesOf`), takes `truthOf(battle)` and `legalActions(battle, side, 'omniscient')`, and
   returns a `jsonCopy` of the whole value.
3. **The loop** (`game.ts`). `PlayGameOptions.agents` is a record of `Agent` per side. `playGame`
   reads each agent's `kind` once, after the format lookup and before the battle is created; a
   kind other than `player` or `oracle` (possible from an untyped caller) is a configuration error
   thrown to the caller, with no record. That one reading decides what the agent is handed, its
   record entry's `kind` and the label, so a `kind` that changes during the game cannot hand truth
   to a game labelled `player`. The label is `oracle` when either side's agent has kind `oracle`,
   otherwise `player`, and is never passed in.
4. **Refusals of an oracle's choice.** The has-to-act check still lists with view `'player'`. An
   oracle's list carries no `possiblyIllegal` flags (only the `'player'` view sets them), so any
   refusal of an oracle's choice is compromised as `choice-refused` at once; the re-ask is for
   player agents only. `observationFor` throws if an oracle side were handed a refusal. That throw
   sits inside the side's guard, so it would be a `simulator-error` compromise naming the side.
   It is unreachable today.
5. **Where `calculator-error` is caught.** `answerOf` takes a thunk around `decide`, and its `try`
   wraps only the agent call: an `AdapterError` becomes `calculator-error` (detail is its `reason`),
   anything else `agent-error`. Building the observation is outside that `try`, inside the guard
   that gives `simulator-error` and `stream-rewritten` as before.
6. **The rule of `oracle-max-damage`** (`packages/oracle-agents`). `info` is `{ id:
   'oracle-max-damage', version: '1', settings: {}, datasets: [] }`. `start` throws an `Error`
   matching `/Generation 9/` unless the format id starts with `gen9`. Among the listed plain moves
   (no modifier):
   - No move listed: the first listed action (team preview `default`, or at a forced switch the
     first listed switch).
   - Exactly one plain move listed (a locked move, a recharge, Struggle, a one-move Pokémon): that
     move, with no calculator query.
   - Otherwise each listed plain move gets an id from the request, `active[0].moves[slot - 1].id`
     (a missing entry throws an `Error` naming side and slot). A move whose
     `moveInfo(format, id).category` is `Status` is skipped. The score is the exact mean of
     `rolls` for a single hit, or the sum of the exact means of `hits` for a multi-hit move. The
     highest score wins; **on a tie the lowest slot wins**. The mean is exact, not rounded.
   - No damaging move: the first listed plain move.
   - Never a gimmick: in Generation 9 every plain move is listed before its variants
     (`actions.ts`), so a plain move is found first.
   - There is no `try`/`catch` around `damageRolls`: a refusal propagates to point 5.
7. **A deviation from the plan.** The plan took the move id from
   `truth.sides[side].active.moves[slot - 1].id`. Slots index the request's move list. On a locked
   or recharge request that list has one move at slot 1, while truth's first move is the Pokémon's
   first real move. So the agent reads the request, and takes a lone listed move without a query.
   Spec 6.7 does not say where the id comes from, so this is a builder's choice, ruled in S1-21.
8. **The position of S1-19: a real game compromised by the calculator.** Format
   `gen9nationaldexag`, battle seed `[1, 2, 3, 4]`.
   - p1: Aegislash @ Leftovers, Stance Change, level 100, EVs 252 HP / 252 SpA / 4 SpD, Quiet,
     Shadow Ball and Flash Cannon. Packed:
     `Aegislash||Leftovers|StanceChange|ShadowBall,FlashCannon|Quiet|252,,,252,4,|||||`.
   - p2: Pikachu @ Light Ball, Static, level 100, EVs 252 Atk / 4 SpD / 252 Spe, Jolly, Quick
     Attack and Thunderbolt. Packed:
     `Pikachu||LightBall|Static|QuickAttack,Thunderbolt|Jolly|,252,,,4,252|||||`.
   - `validateTeam` returns `[]` for both teams.
   - Choices that reach it: both sides play `default` at team preview. At p1's first move
     decision, `oracle-max-damage` asks `damageRolls` with Aegislash as the attacker, and the
     calculator throws an `AdapterError` with reason `unsupported-species` and message
     `the calculator does not know the species "Aegislash"`.
   - The record has label `oracle`; `compromised` is `{ reason: 'calculator-error', side: 'p1',
     detail: 'unsupported-species' }` with that message; `result` is
     `{ ended: false, winner: null }`; p1's only event is `default`. `replayGame` returns `[]`
     for the record and for its JSON round trip. `calculator-error` stops before any submission,
     so replay has no last-event rule for it (decision 0022 point 5).
   - The pinning test is `packages/oracle-agents/test/calculator-error.test.ts`; it fixes both
     packed teams.
9. **Why the calculator refuses Aegislash.** `pokemon-showdown` 0.11.11 names the Shield forme plain
   `Aegislash` (`isNonstandard: 'Past'`, legal in National Dex AG). The Generation 9 data of
   `@smogon/calc` has only `Aegislash-Blade`, `Aegislash-Shield` and `Aegislash-Both`, and
   `COSMETIC_FORME_BASE` in `calc-adapter` has no Aegislash entry.
10. **How the position was found.** A scratch scan compared the simulator's National Dex AG dex with
    the calculator's Generation 9 tables. It found 93 species names missing from the calculator's
    raw table (mostly Gigantamax, Totem, Cosplay Pikachu and cosmetic formes; the cosmetic ones are
    covered by `COSMETIC_FORME_BASE`), 0 items, 1 ability (`No Ability`) and 13 Let's Go moves.
    Aegislash was chosen as an ordinary, legal, non-cosmetic species. The plan's first route,
    `fieldableSpecies(toFormatId('gen9nationaldexag'))`, throws: `MIRRORED_FORMATS` is
    `gen9randombattle` only (`sim-adapter` `dex.ts:70`). So the scan read the simulator's `Dex`
    directly. The other candidates the plan named (a transformed Pokémon, HP above the maximum)
    were not needed.
11. **No fix in this wave.** Whether `calc-adapter` should map `Aegislash` to `Aegislash-Shield`
    is a Stage 0 question, and spec 6.2 limits Stage 0 changes. The test relies on the refusal.
    If the mapping is ever added, the test of S1-22 needs another position.

## What is enforced by code and what by review

- **By code.** The boundary row `'oracle-agents': ['core', 'sim-adapter', 'calc-adapter', 'arena']`
  in `scripts/check-boundaries.mjs`. `check-boundaries.test.ts` lists `oracle-agents` among the
  packages that may not import `testkit`, and has a test that it may not import `tracker`,
  `formats` or `agents`; the check reads `src/` only, and tests may import any package. The label
  cannot be passed in; it follows the agents' kinds.
- **By review.** `oracle-agents` imports `arena` with `import type` only (spec 6.1). The boundary
  check allows a value import from `arena`, so this rule is held by review. So is "only the arena
  builds an `OracleObservation`": `oracleObservation` is exported from the `arena` index, and
  nothing stops another package from calling it.
- **`jsonCopy` in `oracleObservation` is not mutation-detectable.** Removing it fails no test:
  `truthOf`, `legalActions` and `newLines` already return fresh plain data. It stays because spec
  6.4 says the oracle's observation is copied like a player observation. The test in
  `oracle.test.ts` pins the visible contract: an oracle that empties its observation's truth
  teams, `legalActions` and `newLines` produces a record strictly equal to a non-mutating
  oracle's.
- **The Aegislash mapping.** The refusal in point 8 is real behaviour of Stage 0 code, not a stub.

## What was measured

- **Tests of `oracle-agents`:** `max-damage.test.ts` has 13 tests (about 744 ms in all), each game
  stopping right after the decision under test because the p2 stub throws. They cover: most
  damage; the strongest move does nothing (Thunderbolt against Dugtrio); status moves only gives
  move 1; never a gimmick; a format outside Generation 9; the best move in slot 1; an exact tie
  (Thunderbolt in slots 2 and 3) gives move 2; a multi-hit move scored by the sum of its hit means;
  a forced switch gives the first listed switch; a recharge request; and the request slot against
  the truth slot (hand-built observations).
- **Package lockfile:** `package-lock.json` gains 14 lines, only the `oracle-agents` workspace link
  and entry.
- **Measured with `npm run repro` on Windows at `8d35e07`:** `repro: OK, 4 steps passed`, 48 test
  files and 918 tests (smoke tier; 45 and 891 at the end of wave 5), 88 preserved files, 101 files
  in the boundary check (95 before).
- **Nightly schedule** (open since decision 0017 point 4). `nightly.yml` has been on `main` since
  the merge `ed63e17` (05:41 UTC on 2026-12-03), with cron `17 7 * * *`. As of 2026-12-04 03:29 UTC,
  `gh run list --workflow nightly.yml --event schedule` shows no scheduled run at all. The 07:17
  UTC slot of 2026-12-03 passed with no run; the 2026-12-04 slot had not yet come. No cause is
  established.

## Points of earlier records that this record adds to or replaces

- Decision 0020 point 3 says the record's `label` is `'player'` or `'oracle'`, and point 6 says
  the record has label `'player'`. That second statement held while no agent could be an oracle.
  It is replaced for games with an oracle: the label is `'oracle'` when either agent's kind is
  `'oracle'` and `'player'` otherwise (point 3 above).
- Decision 0020 point 6 (the loop asks every side that has a non-empty `'player'` list, using
  `PlayerAgent`) still describes the player path; an oracle is asked through the same loop with an
  `OracleObservation`.
- Decision 0021 point 1 (the re-ask of a flagged refusal) applies to player agents only; an
  oracle's refusal is `choice-refused` at once (point 4 above). Its `calculator-error` reason
  (point 4 there) now has a real game that reaches it (point 8 above).
- Decision 0021 point 4 (`stream-rewritten`) says `playerObservation` throws
  `StreamRewrittenError`. `oracleObservation` throws it too, through the shared stream rule.
- Decisions 0021 and 0022 each end their known gaps with "The `'oracle'` label is still not
  written." That is no longer true: `playGame` writes it, and the tests of this wave show it.
- The Nightly schedule item of decision 0017 point 4, 0021 and 0022 stays open; the status above
  replaces the one in 0022 ("as of 2026-12-04 02:36 UTC").

## What this does and does not show

- A real game whose p1 is `oracle-max-damage` ends `calculator-error` with detail
  `unsupported-species`, unfinished and with no winner, and replays clean. It shows the arena
  does not score a refused query as zero damage.
- It shows one position and one reason. The other reasons of `AdapterError` from `damageRolls` are
  not reached in a real game by this test.
- `oracle-max-damage` is a baseline rule, not a claim about strength; no game result of it is
  recorded here.

## Known gaps

- `import type` from `arena` in `oracle-agents` is held by review (see above).
- The `jsonCopy` of `oracleObservation` has no test that fails without it.
- The refusal-with-a-refused-field path for an oracle side is unreachable and untested.
- Hashes of decision 0022 are still not confirmed on Linux, and no CI run of this commit exists.
  Later: CI run 47256852892 at commit `b9b068d` (ubuntu) confirmed them.
- The position of S1-22 depends on a gap in `calc-adapter`; closing the gap changes the test.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md` are updated in
  the same change.
- Later waves may hand ground truth to an agent only as an `OracleAgent`, and must treat a record
  labelled `oracle` as one that a player could not have produced.
