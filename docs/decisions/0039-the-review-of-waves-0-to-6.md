# 0039. The review of waves 0 to 6

Date: 2026-12-07. Status: accepted.

## Context

Waves 0 to 6 of the implementation plan for Stage 2 were pushed as stacked pull requests, with CI green on
Windows and Linux and the full tier green on `e5a8e80`, the end of wave 6. Each wave's diff was then reviewed.
The fixes are on the branch `stage2/review-fixes`, on top of wave 6, as their own pull request, rather than a
rewrite of the pushed branches. This record gives what was fixed and why, what was found and left, and the
counts. Wave 7 starts at decision 0040.

## Decision

1. **The tracker shows every effect the stream starts** (wave 2, decision 0031; `packages/tracker/src/tracker.ts`,
   `packages/testkit/src/tracker-check.ts`). The tracker created an effect only on a `|-start|` line. Destiny
   Bond (`|-singlemove|`), must-recharge (`|-mustrecharge|`), the effects Psych Up copies (`|-copyboost|`:
   focusenergy, laserfocus) and the one-turn effects (`|-singleturn|`: Protect, Roost, Endure and the like)
   never reached the view, and check 18 (`effects`) passed, because it looked only from the tracker to the truth.
   - *The tracker.* `noteAdded` now adds, after each line, every volatile the client holds on an active Pokémon
     that the tracker lacks, dated with the client's turn. Five are left out: `formechange`, `transform` and
     `terastallize` (the view holds them in the species and the Tera type) and the client's item marks
     `itemremoved` and `airballoon` (the item field holds them).
   - *Check 18.* It also looks the other way: a volatile in the truth that some `EFFECT_IDS` row targets must be
     tracked under a row that targets it.
   - *`EFFECT_IDS`.* It gains same-id rows for protect, roost, endure, followme, ragepowder, spotlight,
     helpinghand, magiccoat, snatch, grudge, rage, beakblast, focuspunch, shelltrap and maxguard; null rows, each
     with its cause, for craftyshield, matblock, quickguard and wideguard (side conditions) and instruct (no
     volatile); and gmaxcentiferno and gmaxsandblast, which map to partiallytrapped.
   - *Protect.* A tracked `protect` matches any of the volatiles of the protecting moves (`PROTECT_FAMILY`:
     protect, spikyshield, kingsshield, banefulbunker, obstruct, silktrap, burningbulwark), since all of them
     write `-singleturn … Protect`.
   - *Trapped.* The simulator drops `trapped` without a line when the Pokémon that set it leaves (a linked
     volatile); the client kept it. The tracker now removes it when the opposing active Pokémon switches, is
     dragged or faints.
   - *Result.* The seeded games at both tiers pass. The OU seed showed protect and roost before their rows
     existed.

2. **The player's view checks that the request is its own side's** (wave 3, decision 0032;
   `packages/player-view`). `readRequest` reads the request's `side.id` (p1 or p2), returns it, and refuses a
   Pokémon whose ident is on the other side. `createPlayerView` refuses a request for another side before the
   tracker takes any line. Before, only the observation's side label was compared, so another side's request
   under this side's label would have put the opposing team into `team` without an error. No game was affected:
   the arena hands each side its own request.

3. **The set table refuses a species with no sets** (wave 5, decisions 0035 and 0036). `parseSetTable` fails
   with `no sets`. `startSets` throws `unlisted-species` for an empty list, where it was a `TypeError` in
   `sampleSets`; a species whose listed sets are all empty is now treated as a species with no entry.

4. **The tracker** (wave 1, decision 0030). An item that arrives by Pickup is marked not original
   (`ITEM_SOURCES`); no gen9randombattle set has Pickup. An unreachable line in the `-curestatus` branch is gone.

5. **Tests.** The ladder's seed-range test plays no game on the reporting seeds any more: its agent throws at
   the first decision, and the manifest still records the reporting range. The specification's section 6.11 asks
   for this, and the exception that decision 0034 recorded no longer applies. The full-tier exact rebuild of the
   set table times out at 15 minutes. The nightly job's limit is 30; the nightly run on `e5a8e80` took about 11
   minutes on Linux and 13 on Windows in all.

6. **Documents.** `docs/ARCHITECTURE.md` said the view holds the opposing side's `TrackedBattle`; it holds the
   one of its own stream, both sides. Points 4 and 5 of decision 0030 are corrected in place:
   - The `counts` row said `faintedCount` equals the truth; the code allows it below the truth by one for each
     fainted Illusion user of that side (the `slack` line of `tracker-check.ts`).
   - The `item` row said that for a gone item truth no longer holds it; the code passes unless every holder
     still holds it, which is wider only with an Illusion user.
   - Point 5 said none of the exceptions is a tolerance on a value; two are, the fainted-count slack and the
     Leppa Berry allowance (10 PP in all, `LEPPA_PP`).

   The comment on `enteredTurn` in `packages/tracker/src/types.ts` now says that a Baton Pass or Shed Tail
   switch is a new arrival. `docs/INFORMATION_BOUNDARIES.md` says the view refuses a request for another side.

7. **Known and left.**
   - Check 15 (`moveUses`) bounds the count from above only.
   - The view test's opposing-fact check searches both sides' lines by substring, and it hands the views the
     oracle's action listing, not the player's.
   - The boundary check reads only `@battlelens/*` and relative specifiers, not `file:` URLs, absolute paths or
     `createRequire`.
   - The same-rule test's cause classifier does not tie a cause to the difference.
   - The ladder's manifest names `options.table` even when the caller supplies the agents, and
     `belief-max-damage` does not compare the table's format with the game's.
   - `defendersOf` makes one guess per set although many sets give the same query: about five times the queries
     needed. That matters for the look-ahead agents.
   - Encore's move after a Dancer copy may differ from the simulator's. It would be a loud mismatch; it was not
     seen.
   - A Roost user that has lost its Flying type holds `roost` in the truth, and the client does not file it. It
     is mid-turn only and was not seen.
   - The trap effects reach the tracker because the protocol library rewrites `|-activate|…|trapped` and the
     partial-trap moves to `|-start|` (its `STARTABLE` list). A change to that library would change this.
   - The specification states the failure threshold of the failure measurement as a count (at most 5 in at
     least 6,000 decisions), not a rate. Wave 8 must settle it.

## Consequences

- Decisions 0030, 0031, 0032 and 0034 each end with a note that this record corrects or extends them.
- Pinned hashes did not change.
- Counts. `npm run repro` on the development machine (Windows) at `fe43ab3`, the last code commit (clean tree):
  `repro: OK, 4 steps passed`, 66 test files and 1348 tests (1347 passed, 1 skipped: the exact rebuild of the
  set table, which runs in the full tier only) against 66 and 1335 at the end of wave 6 (13 tests more, no new
  test file), 88 preserved files matching, 143 files passing the boundary check (unchanged). The seeded tracker
  test also passes at the full tier (9 tests, 60 random-battle games). The tests added are in
  `packages/beliefs/test/beliefs.test.ts`, `packages/beliefs/test/table.test.ts`,
  `packages/player-view/test/request.test.ts`, `packages/player-view/test/view.test.ts`,
  `packages/testkit/test/tracker-check.test.ts` and `packages/tracker/test/tracker.test.ts`;
  `bench/test/ladder.test.ts` and `bench/test/sets.test.ts` changed existing tests.
- The next free decision number is 0040.
