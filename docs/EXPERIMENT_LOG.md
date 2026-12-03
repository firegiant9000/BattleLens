# Experiment log

This file records every experiment preserved under `experiments/`: what it asked, what it found,
what is wrong with it, and what Stage 0 did with it. It is written for a reader who has not seen
any of the earlier reports.

## The three rounds

BattleLens analyses Pokemon Showdown battles. Before the repository existed, three rounds of
experiments were run to find out what was feasible.

- **Round 1** (`experiments/round1/`, six scripts) asked whether the pieces exist at all: can the
  Showdown simulator run the formats BattleLens needs, can its state be copied, can the damage
  calculator and the protocol client be used.
- **Round 2** (`experiments/round2/`) tested the same ideas with assertions and fixed seeds:
  formats (A), copying state (B), search speed (C), head-to-head matches between simple players
  (E), a small learned evaluator (F), calculator against simulator (G1), an outside engine
  against both (G2), and a tracker that follows a battle from the player's side (H). It also holds
  one reproduction of an upstream bug and a shell runner.
- **Round 3** (`experiments/round3/`) asked whether the round-2 evaluator transfers to other
  generations and opponents (T1, T2), how fast and reproducible a self-play arena is (T3, T4),
  and how often round 2's silent fallbacks had actually fired (an audit).

The three folders are read-only. Their bytes are the bytes of the delivered archives, listed in
`experiments/MANIFEST.sha256` and checked by `npm run verify:preserved` (see
`experiments/README.md` and `docs/decisions/0002-preserved-experiments.md`). Nothing in
`packages/`, `bench/` or `scripts/` imports from them.

Every number below is copied from the file named next to it. Paths without a folder are inside
the round being discussed. Where a result is not in a bundle, the entry says "not recorded in the
bundle". "Untested" means that Stage 0 has no automated test of it.

### How the bundles group things

The bundles follow the grouping the task list used, with these points to know:

- Round 1 has six scripts plus a helper, `teams.js`, which is not an experiment. Its README also
  records a poke-engine benchmark that has no script in the bundle (see the Round 1 section).
- Round 2's `exp/b_state.js` runs B1, B1b, B2, B3, B4 and B5 in one script and one output,
  `out_b.txt`. B6 is a separate script, `exp/b6_follow.js`.
- Round 2's G2 and round 2's Experiment E have several output files each (listed in the entries;
  `out_e1.txt`, `out_e4.txt` and `out_e5.txt` are in the E entry).
- Round 3 has six pieces, not four: T1 and T2 are one script (`exp/t_transfer.py`), T3 and T4 are
  separate scripts, and the bundle adds an audit (`exp/audit_masked_errors.js`) and a data
  generation step (`exp/t_gen_data.js`). Both are given entries.

### Defects that recur

These apply wherever an entry cites them.

- **Failed evaluations scored as losses.** `round2/lib/search.js:30` catches any exception in a
  one-turn evaluation and returns `NaN`. `round2/lib/agents.js:108` drops `NaN` samples and
  `agents.js:110` returns `-1`, the worst value for the side choosing, when every sample failed.
  The `search_hp` and `search_lr` players take one sample per cell, so one failure gives `-1`; the
  `_om` players take three samples and drop a single failed one (`round2/exp/e_matches.js:14-18`).
  `round3/out/audit_masked_errors.txt` names the same path: "search evaluations returning NaN
  (scored as -1)".
- **Failed choices replaced silently.** `round2/lib/agents.js:128` to `133` catches an exception
  from a player's choice, undoes both choices and plays the first legal default instead, without
  recording that it happened. `round2/exp/b6_follow.js:30` does the same in the "truth" battle.
  Experiment E plays through `playGame` in `agents.js`.
- **Calculator failures turned into zero damage.** The specification states that cosmetic
  formes (Gastrodon-East, the Florges, Vivillon, Minior, Alcremie, Sawsbuck and Furfrou variants)
  made the calculator's `Pokemon` constructor throw, in about 1.1% of Gen 9 Random Battle team
  slots, and that the round-2 and round-3 helpers caught the exception and used zero damage. The
  1.1% is the specification's figure and is in no bundle file. Separately,
  `round3/out/t_arena_formats.txt` counts 154 failed `Pokemon()` constructions in 100 Gen 9
  Random Battle games. Furfrou is named by the specification but cannot appear on a Gen 9 Random
  Battle team in the pinned simulator: the forme table in `packages/calc-adapter/src/formes.ts`
  has no Furfrou entry. In round 2 the path is `round2/lib/calcbridge.js:33` (returns `null` when
  `new calc.Pokemon` throws), then `:44` (`rolls` returns `null`), then `:57` (`expectedPct`
  returns 0 for `null`); `:46` and `:48` do the same for the move and the calculation, and
  `round2/lib/agents.js:18` (`catch (err) { e = 0; }`) is a second net. In round 3 the catching
  code is `round3/lib/arena.js:25` (returns `null`) and `:38` (`catch (err) { e = 0; }`).
- **Oracle information.** Players and models in rounds 2 and 3 were handed the whole battle, not
  what one player can see. Each entry says where this applies.

## Overview

| Experiment | Round | Result in one line | Status in Stage 0 |
| --- | --- | --- | --- |
| `e1_mechanics.js` | 1 | Mega, Z-Move and Tera all appear in one National Dex AG battle | preserved only |
| `e2_state.js` | 1 | State can be serialized and cloned; reusing one parsed object fails with "Infinite loop" | preserved only |
| `e2_shared_object_trap.js` | 1 | Shared object: 61 of 300 clones step, 239 fail | preserved only |
| `e3_exampleA.js` | 1 | Damage and speed numbers and a 4,800-simulation payoff table for one position | preserved only |
| `e4_calc.js` | 1 | Calculator handles six Mega, Z-Move and Tera cases | preserved only |
| `e4_protocol_view.js` | 1 | Player view and spectator view differ in HP lines; client tracks state | preserved only |
| A | 2 | One wrapper runs four formats; 40 of 40 random games finish in each | ported to a test |
| B1 | 2 | A restored battle shares its log array with its source | ported to a test |
| B1b | 2 | The round-1 "Infinite loop" is the shared log passing a 1000-line guard | ported to a test |
| B2 | 2 | Snapshot then restore: 0 divergences at 533, 339 and 354 points | ported to a test |
| B3 | 2 | 20 assertions on named mechanics after snapshot and restore all pass | ported to a test |
| B4 | 2 | Field-by-field ablation of what a rebuild needs | not ported, untested |
| B5 | 2 | Snapshot 0.39 ms, restore 0.73 ms, replay of 40 decisions 24.3 ms | not ported, untested |
| B6 | 2 | Followed 54 of 60 Random Battle games with re-rolled RNG (uses oracle information) | historical |
| C | 2 | 599 evaluations per second; two workers give 1.68x; search-budget table | C2 to C4 ported to a benchmark |
| E | 2 | Search players beat max-damage in some set-ups (oracle, unequal samples) | historical |
| F | 2 | 17-feature logistic evaluator log-loss 0.5661 against 0.5767 for HP only | replicated in `research/ml` |
| G1 | 2 | Simulator damage inside the calculator's roll set on 99.27% of non-critical hits | ported to a test |
| G2 | 2 | poke-engine agrees with the calculator within 1 HP on 63.9% to 94.3% depending on build | historical |
| H | 2 | Tracker matched the simulator at every decision point checked | ported to a test |
| upstream log-alias reproduction | 2 | Prints that the log array is shared and grew from 22 to 38 lines | copied to `docs/upstream/` |
| `run_all.sh` | 2 | Runner for round 2; could not fail | historical |
| T1 | 3 | Gen 9 evaluator transfers to Gen 6, 7 and 8 Random Battle with small gaps | preserved only |
| T2 | 3 | Mixed-opponent training helps on a shifted opponent, not on an unseen one | preserved only |
| T3 | 3 | 26.9 games per second serial, 36.8 with two processes; replays exact | preserved only |
| T4 | 3 | Determinism and replay in four formats; 154 and 296 constructor failures | preserved only |
| Audit of masked errors | 3 | 0 failed choices in 250 games and 0 NaN in 139,624 evaluations over 150 games (4 of E's 6 match-ups) | preserved only |
| Data generation (`t_gen_data.js`) | 3 | Six seeded datasets, 0 choice errors | preserved only |

## Round 1

Run on 26 November 2026 on a 2-vCPU 2.1 GHz Xeon with Node 22: pokemon-showdown 0.11.11,
@smogon/calc 0.12.0, @pkmn/client 0.7.4 (`round1/README.md`). The README's own caveats apply to
all six entries: "All sets and spreads are guesses made to resemble the examples in the brief"
and timings "are from a slow shared machine". The teams (`round1/teams.js`) are stand-ins, not
real tournament teams. Round 2 re-ran all six scripts against the same versions
(`round2/out_round1_rerun_diff.txt`): `e1.log`, `e2_trap.log`, `e4a.log` and `e4b.log` had no
differing line, `e3.log` differed in one timing line and `e2.log` in four timing lines.

The README also records a benchmark of an outside engine, poke-engine: "101 states x 100,000
MCTS iterations in 33.25 s on one thread" (`round1/README.md:31`). The bundle has no script or
log for it; the number is recorded in the README only and is untested.

Stage 0 did not port, test or re-run any round-1 script. Round 1 is preserved only.

### e1_mechanics.js

- **Asked:** can the simulator run National Dex AG, accept custom rules, and show Mega
  Evolution, Z-Moves and Terastallization in one battle.
- **Result** (`round1/e1.log`): the format exists ("[Gen 9] National Dex AG"); both test teams
  are legal there. The rule `Force Monotype = Flying` rejected Pinsir on one side and Ogerpon and
  Metagross on the other. `-Magearna, -Metagross-Mega` rejected the opponent's team only. The
  protocol log has `|-terastallize|`, `|-zpower|` and two `|-mega|` lines. Battle turn at the end:
  4.
- **Known defects:** the teams are guessed stand-ins. One line reads "after T1: opp active
  Ogerpon-Hearthflame terastallized= undefined hp 0/301"; the bundle does not explain it.
- **Stage 0:** preserved only. Round 2's A (below) repeats the question with assertions and has
  tests.

### e2_state.js

- **Asked:** can a battle be serialized and cloned, can the RNG be re-seeded, can state be
  injected, what are the legal actions, how fast is it.
- **Result** (`round1/e2.log`): serialized state 27,586 bytes; two clones given the same choices
  produce identical logs; the original is untouched (turn 2 against the clone's turn 3).
  Deserialize 0.73 ms per clone over 300 clones, serialize 0.21 ms per call. 200 re-seeded samples
  of one pair of moves: 184 both alive, 9 Ogerpon knocked out, 7 Dragonite knocked out. Clone plus
  one turn 1.92 ms, "522 one-turn evaluations/sec (single thread)". 200 random playouts: 18.2 ms
  each, 18.1 turns on average, results `{ Me: 26, Opp: 174, '': 0 }`. Line 2g: "reusing one parsed
  object across clones FAILS: Infinite loop".
- **Known defects:** the timings were not reproduced: the round-2 re-run
  (`round2/out_round1_rerun_diff.txt`) measured 1.36 ms per clone, 0.48 ms per serialize, 359
  evaluations per second and 34.3 ms per playout. The "Infinite loop" was left unexplained here;
  round 2 explained it (B1b).
- **Stage 0:** preserved only. The state-copy findings were re-tested in round 2 (B1 to B3) and
  those are ported.

### e2_shared_object_trap.js

- **Asked:** does reusing one parsed JSON object across clones corrupt the simulator, and does
  calling `makeRequest` change that.
- **Result** (`round1/e2_trap.log`): four configurations. With a fresh parse per clone, 300 of 300
  succeed (with and without `makeRequest`). With one shared object, 61 succeed and 239 fail with
  "Infinite loop" (also with and without `makeRequest`).
- **Known defects:** none recorded in the bundle. It shows the symptom, not the cause.
- **Stage 0:** preserved only; the cause is round 2's B1 and B1b, which are ported.

### e3_exampleA.js

- **Asked:** for one example position (Dragonite against Ogerpon-Hearthflame), what do the
  calculator and the simulator say about damage, speed and a two-turn payoff table.
- **Result** (`round1/e3.log`): speeds Dragonite 259, Dragonite +1 388, Ogerpon-H (Jolly) 350. Dragonite's
  Earthquake against the Tera Fire Ogerpon: "282-334 (93.6 - 110.9%) -- 62.5% chance to OHKO". The
  simulator table (400 RNG samples per cell, 12 cells): for example "Dragon Dance -> Earthquake"
  against "Ivy Cudgel x2" knocked out Ogerpon 100% of the time and Dragonite 0%; "Earthquake ->
  Earthquake" against the same knocked out Ogerpon 75% and Dragonite 25%. "(4800 two-turn
  simulations in 7506 ms)".
- **Known defects:** the sets and spreads are guesses (`round1/README.md`). The round-2 re-run
  took 11097 ms for the same simulations (`round2/out_round1_rerun_diff.txt`).
- **Stage 0:** preserved only.

### e4_calc.js

- **Asked:** does @smogon/calc handle Mega, Z-Move and Tera cases with National Dex content.
- **Result** (`round1/e4a.log`): six calculations, all returned. For example Dragonite's
  Supersonic Skystrike (175 BP) against Tera Fire Ogerpon-Hearthflame: "372-438 (123.5 - 145.5%)
  -- guaranteed OHKO"; Mega Metagross Meteor Mash against Skarmory: "59-69 (17.6 - 20.6%) --
  possible 5HKO".
- **Known defects:** none recorded in the bundle. It does not compare the calculator with the
  simulator; that is round 2's G1.
- **Stage 0:** preserved only; the calculator adapter and its comparison with the simulator are
  covered by the G1 port.

### e4_protocol_view.js

- **Asked:** what does a player see compared with a spectator, and can @pkmn/client track state
  from the player's stream.
- **Result** (`round1/e4b.log`): 52 protocol lines visible to player 1. The player sees its own
  HP exactly ("|-damage|p1a: Dragonite|207/323") where a spectator sees a percentage
  ("65/100"); the opponent's HP is a percentage in both views (35/100). The client tracked the
  opponent's active Pokemon as Ogerpon-Hearthflame-Tera with revealed moves `rocktomb` and
  `swordsdance`, attack boosted 3, and item "(unknown)". "handler errors: 0 | turn: 3".
- **Known defects:** one short game; no comparison with ground truth. Round 2's H adds that.
- **Stage 0:** preserved only; H is the ported version.

## Round 2

Run on 2 virtual cores at 2.1 GHz, Linux, Node 22.23.5, Python 3.13, with exact versions in
`round2/package.json` and `package-lock.json` (`round2/README.md`). Game content is seeded, so
assertion results, match outcomes and the F dataset reproduce on the same package versions;
anything measured in milliseconds does not (`round2/README.md`, "What is deterministic"). The
README's caveats: "Every agent in E and F sees both teams. Opposing 'worlds' in C differ only by
item and spreads. Teams are fixtures. Nothing here was run in a browser, against a human, or
against another project's bot."

`npm run repro:historical` (task S0-16, being built when this file was written) re-runs five
round-2 scripts in a temporary copy and compares their output with the captured files. This file
claims no result for it. The entries for A, B, B6, G1 and H say which script and file it uses.

### A: one wrapper across four formats

- **Asked:** can one wrapper run Gen 9 OU, National Dex OU, National Dex AG and Random Battle,
  and how do the formats differ.
- **Result** (`round2/out_a.txt`, 16 `ok:` lines, per `round2/README.md`): team legality differs
  by format (A1; for example all four test teams are legal in `gen9nationaldexag`, while
  `gen9ou` rejects National Dex team ND_A with "Charizard (Charizard-Mega-Y) does not exist in
  Gen 9."). Gimmicks offered differ (A2): `gen9ou` offers Tera to 6 and no
  Mega or Z; `gen9nationaldexag` offers 1 Mega, 1 Z and 4 Tera on team A, and never offers Tera to a
  Mega Stone or Z-Crystal holder. One battle used Mega, Z-Move and Tera (A3). Random playouts
  (A4): `gen9ou` 40/40 finished, average 74.6 turns, 0 errors, 16.0 playouts per second;
  `gen9nationaldex` 40/40, 77.8 turns, 18.7 per second; `gen9nationaldexag` 40/40, 72.8 turns,
  20.2 per second; `gen9randombattle` 40/40, 55.9 turns, 20.0 per second.
- **Known defects:** fixture teams, not tournament teams. Throughput figures are timings and vary.
- **Stage 0:** ported to `packages/testkit/test/experiment-a.test.ts`, which has describe
  blocks for A1 (legality), A2 (gimmicks offered), A3 (one scripted battle with Mega, Tera and Z)
  and A4 (seeded playouts finish in every format), plus tests of `randomActions` and
  `randomPlayout`. Re-run by `npm run repro:historical` (`exp/a_formats.js` against `out_a.txt`).

### B1: shared-log bug

- **Asked:** why does reusing one parsed JSON object corrupt later clones.
- **Result** (`round2/out_b.txt`, section B1; the script is `exp/b_state.js`): the parsed object's
  log array is the same array as the restored battle's and as the original battle's. "parsed.log
  length before=54 after stepping the first clone=65"; the original battle's log was extended too.
  A second clone is at turn 2 but already holds "|turn|3". A fresh `JSON.parse` per clone gave
  200 of 200 identical clones after one step; `structuredClone` per clone was also safe.
- **Known defects:** none recorded in the bundle.
- **Stage 0:** ported to `packages/testkit/test/experiment-b.test.ts` (block "B1: a battle
  restored from a snapshot string shares nothing with its source"). Re-run by
  `npm run repro:historical` (`exp/b_state.js` against `out_b.txt`).

### B1b: the round-1 "Infinite loop"

- **Asked:** can the round-1 failure be reproduced and tied to the shared log.
- **Result** (`round2/out_b.txt`, section B1b): with a shared object, 69 of 300 clones succeeded;
  the first error "Infinite loop" came "when shared log had grown from 35 to 1006 lines"; the
  throw happens exactly when `log.length - sentLogPos` exceeds the simulator's 1000-line guard;
  300 of 300 with a fresh parse per clone; 300 of 300 with the shared object and only its log
  array copied per clone. (The round-1 trap log shows 61 of 300 succeeding, not 69; the runs
  differ and the bundle does not say why.)
- **Known defects:** none recorded in the bundle beyond the 61 against 69 difference.
- **Stage 0:** ported to `experiment-b.test.ts` (block B1b, 300 clones each taking a different
  pair of actions). Re-run by `npm run repro:historical`.

### B2: snapshot and restore property test

- **Asked:** does snapshot then restore change the future of a battle.
- **Result** (`round2/out_b.txt`, section B2): `gen9randombattle` (60 games) 533 snapshot points,
  0 divergences; `gen9nationaldexag` (30 games) 339 points, 0; `gen9ou` (30 games) 354 points, 0.
  Each compared the original and the restored copy for 4 further decisions.
- **Known defects:** four decisions is a short horizon; the games are random play on fixture or
  random teams.
- **Stage 0:** ported to `experiment-b.test.ts` (block B2, which also checks that the comparison
  can fail: a copy that took a different action, and a copy under another seed). Re-run by
  `npm run repro:historical`.

### B3: named mechanics survive snapshot and restore

- **Asked:** do specific mechanics (choice lock, PP, a removed item, hazards, weather, a screen,
  the Protect counter, Encore, a delayed move, a forced switch, a Substitute, Tera) survive.
- **Result** (`round2/out_b.txt`, section B3): all 20 assertions (`ok:` lines, covering about a
  dozen mechanics) pass, for example "Knock Off
  31/32 after one use", "snow with 3 turns left", "Future Sight pending, lands on turn 8", "sub HP
  75 preserved". The script printed "(Garganacl survived; forcing a faint path instead)".
  README totals: out_b.txt 35 `ok:` lines, no failures.
- **Known defects:** none recorded in the bundle. Disable and Taunt were not asserted as such:
  the one line titled "Disable/Encore" (`out_b.txt:31`) reports volatiles of only `encore,stall`.
- **Stage 0:** ported to `experiment-b.test.ts` (block B3, three tests), and the file adds golden
  tests for Disable and Taunt, which round 2 did not assert. Re-run by
  `npm run repro:historical`.

### B4: field ablation

- **Asked:** which groups of state fields does a from-scratch reconstruction need.
- **Result** (`round2/out_b.txt`, section B4): in `gen9randombattle` (120 positions), reverting
  `turn_counter` or `forme_types_gimmick` made the next 3 decisions diverge in 120 of 120
  positions; `positions` 119/120; `hp_status` 116/120; `prng` 89/120 (74%); `pending_request`
  44/120; `volatiles` 7/120; `other_side`, `side_history` and `gimmick_flags` 0/120; reverting
  nothing 0/120. In `gen9nationaldexag` (60 positions) `turn_counter` 60/60, `prng` 40/60.
- **Known defects:** none recorded in the bundle.
- **Stage 0:** not ported; untested.

### B5: cost of three reconstruction strategies

- **Asked:** what do snapshot and restore, and replay from the start, cost.
- **Result** (`round2/out_b.txt`, section B5): "snapshot (toJSON+stringify): 0.39 ms | restore
  (parse+fromJSON): 0.73 ms | replay 40 decisions from turn 0: 24.3 ms | state size 60 KB".
- **Known defects:** timings, not reproducible exactly.
- **Stage 0:** not ported as a test. Snapshot and restore are measured again in the Stage 0
  throughput benchmark; this entry itself is untested.

### B6: following a real battle by re-rolling the RNG

- **Asked:** can a second simulator copy follow a battle it did not generate, by re-rolling its
  own random numbers at each step until the event structure matches (`round2/exp/b6_follow.js`,
  header comment).
- **Result** (`round2/out_b6.txt`): `gen9randombattle`, 60 games: followed 54/60 to the end (1547 of
  1553 steps matched), final visible state identical in 54/54; re-rolls per step median 1, 90th
  percentile 3, 99th percentile 39, max 339. `gen9ou`, 20 games: 19/20 (605/606 steps).
  `gen9nationaldexag`, 20 games: 9/20 (429/440 steps), 1 step where the follower found the choice
  illegal.
- **Known defects:**
  - **It used oracle information.** The follower is created from the same teams as the real
    battle, with the real battle's observed genders, and is given both players' choices and the
    real log for each step, copying HP "(here: exact HP)" (`round2/exp/b6_follow.js:3-7` and
    `:15-20`; `round2/out_b6.txt` header: "teams known, RNG unknown"). A real player does not know
    the opponent's team, sets, choices or exact HP.
  - Hidden random durations (sleep, confusion) are not copied, so "some later steps can become
    unmatchable" (`b6_follow.js:7`); a step where the follower finds the recorded choice illegal
    also ends a game (`b6_follow.js:39` and `:42`). The bundle does not say which cause ended
    which game (`out_b6.txt` lists only "games lost at: step 15 turn 11; ...").
  - The truth battle uses the silent choice fallback (`b6_follow.js:30`).
- **Stage 0:** historical; not ported, imported or imitated. Re-run by `npm run repro:historical`
  (`exp/b6_follow.js` against `out_b6.txt`).

### C: search throughput, brute force, anytime search

- **Asked:** how fast is one-turn evaluation, what does a brute-force reference cost, and how
  well does a time-limited search pick the reference-best action under three elimination rules.
- **Result** (`round2/out_c.txt`; "captured on an idle machine from a clean checkout" per the
  README): C1 with Tera variants 13 x 13 = 169 joint actions, without 9 x 9 = 81. C2 serial: "599
  evaluations/s ... 1.67 ms each". C3 brute force: "8 worlds x 20 seeds x 9 x 9 = 12960
  evaluations: 18.3 s serial (708/s)". C4: one worker thread 725/s (1.02x), two workers 1187/s
  (1.68x). Six positions each with a table of action values. C5: "variance ratio 1.05x" for common
  random numbers. C6 (36 cases per row): for example "none @1000 ms" picked the reference-best
  27/36 and a top-2 action 36/36, mean regret 0.0002; "uniform @3000 ms" 16/36, 30/36, regret
  0.0123; "equilibrium+CI @3000 ms" 28/36, 33/36, regret 0.0003.
- **Known defects:** a failed evaluation returns `NaN` (`lib/search.js:30`). C calls
  `S.evalPair` directly and never uses `lib/agents.js`, so the `-1` scoring does not apply to it.
  Instead C drops `NaN` samples from its value tables (`exp/c_search_perf.js:126`, `:144`,
  `:162`) and counts a failed evaluation as an evaluation in its throughput loops (`:13`, `:74`),
  so the throughput figures include failed evaluations. The output does not say how many failed.
  Opposing "worlds" differ only by item and spreads (`round2/README.md`). Throughput and evaluations per budget "will differ on other
  hardware".
- **Stage 0:** only the throughput measurements C2 to C4 were ported, to
  `bench/suites/throughput` (a benchmark, not a test: it writes dated result folders). C1, C5 and
  C6, the brute-force reference and the search code are untested and not ported.

### E: paired head-to-head matches

- **Asked:** do simple search players beat a max-damage player, does an opponent model help, and
  does a learned evaluator beat an HP evaluator, with each team pair and seed played twice with
  the sides swapped (`round2/exp/e_matches.js` header comment).
- **Result** (`round2/out_e_summary.txt`; the per-game data are the six `round2/out_e_*.csv`
  files): max-damage vs random 300 games, 99.0% [97.1, 99.7]; 1-turn search with worst-case
  opponent and HP evaluator vs max-damage 300 games, 37.7% [32.4, 43.3]; same with an opponent
  model 300 games, 66.0% [60.5, 71.1]; learned vs HP evaluator (worst-case opponent) 100 games,
  64.0% [54.2, 72.7]; opponent model with learned evaluator vs max-damage 300 games, 87.7% [83.5,
  90.9]; learned vs HP (opponent model) 240 games, 77.1% [71.4, 81.9]. Three small files hold
  per-match totals: `round2/out_e1.txt` ("search_hp won 113/300 (37.7%); pairs: search_hp won both
  14, maxdmg won both 51, split 85"), `out_e4.txt` ("search_hp_om chose a voluntary switch on
  3155/9079 move decisions (34.8%)"; won 198/300, 66.0%) and `out_e5.txt` ("search_lr_om chose a
  voluntary switch on 1622/6896 move decisions (23.5%)"; won 263/300, 87.7%). `run_all.sh` does
  not produce them. The learned evaluator is read from `round2/model_f_logistic.json`, which F
  wrote (`exp/e_matches.js:10`).
- **Known defects:**
  - **It used oracle information.** The summary says "All agents see both teams (oracle
    information). The opponent model is the opponent's actual policy, so those rows are an upper
    bound for opponent modeling." The learned evaluator "was trained on games between max-damage
    players, i.e. on this opponent's own distribution" (`out_e_summary.txt`).
  - **Unequal sample counts.** Four match-ups have 300 games, one 100 and one 240
    (`out_e_summary.txt`, "games" column; the CSVs have 150, 50 and 120 pairs).
  - **It omitted Terastallization.** Every player's legal choices are requested with
    `{ gimmicks: false }` (`round2/lib/agents.js:69`, `:73`, `:94`, `:97`, `:131`), so no Mega, Z or
    Tera choice is ever made.
  - **It masked errors by design.** A failed choice is replaced by the first legal default
    (`agents.js:128-133`) and a failed evaluation becomes `NaN` (`search.js:30`), which
    `agents.js:108-110` drops and, only when every sample of a cell failed, scores as `-1`. The
    one-sample players (`search_hp`, `search_lr`) score a single failure as `-1`; the `_om`
    players take three samples and drop a single failed one. Neither path is counted or logged
    in the round-2 outputs. Round 3's audit (below) re-played four of E's six match-ups (not the
    two learned-against-HP ones) and found 0 failed choices in 250 games and 0 `NaN` evaluations
    in 139,624 evaluations over 150 games.
  - **It stopped two runs early.** The README says "Experiment E's two 'learned vs HP' runs were
    stopped early (100 and 240 games); the CSVs hold exactly what was played"
    (`round2/README.md:53`). `run_all.sh:28-29` asks for 50 and 120 pairs, which are the 100 and
    240 games that were played (the CSVs have 50 and 120 rows), so the runner as preserved shows
    no larger planned count; the statement rests on the README sentence alone.
  - Calculator failures became zero damage inside the max-damage and feature code
    (`calcbridge.js:33`, `:44`, `:57`; `agents.js:18`).
- **Stage 0:** historical; not ported, imported or imitated, and none of it is tested. The files
  `lib/search.js`, `lib/agents.js` and `exp/e_*` stay as a record only. Not re-run by
  `npm run repro:historical`.

### F: small learned evaluator

- **Asked:** does a small model predict the winner of a Gen 9 Random Battle game better than
  remaining HP does (`round2/exp/f_gen_data.js`, `exp/f_train.py`).
- **Result** (`round2/out_f_train.txt`): 2,400 training games / 44,944 positions, 600 test games
  / 11,122, shifted test 800 games / 22,767. Held-out log-loss: constant 50% 0.6931; logistic on
  HP and pieces alive only 0.5767 (AUC 0.763); logistic on all 17 features 0.5661 (AUC 0.776);
  gradient-boosted trees 0.5628 (AUC 0.778). On the shifted test (800 games played with more
  random moves): 0.5961 for HP only and 0.6000 for all 17 features, so the order reverses.
  "log-loss gain of all-features logistic over HP-only: 0.0106, 95% game-level bootstrap CI
  [0.0039, 0.0171]". Data generation: 3000 games, 56066 rows, 139 s (`out_f_gen1.txt`); 800 games,
  22767 rows, 50 s (`out_f_gen2.txt`). The fitted weights are in `round2/model_f_logistic.json`,
  which Experiment E reads.
- **Known defects:** the features are oracle features, computed from the full simulator state
  including what the opposing player could not see (`research/ml/README.md`). The games were
  played by `lib/agents.js`, with its silent fallbacks and zero-damage calculator failures (see
  "Defects that recur"). The shifted sample favours HP only.
- **Stage 0:** the basis of the replication in `research/ml` (`research/ml/README.md`). It repeats
  the logistic-regression part of `exp/f_train.py` on the preserved `data_f_main.csv` and
  `data_f_shift.csv`. Quoting that README: on 600 held-out games the 17-feature model had a
  log-loss of 0.5661 and the HP-and-pieces-alive model 0.5767, with 2,400 training games, 600
  test games and 56,066 rows, each required within 0.001; on the shifted sample 0.6000 and 0.5961.
  Left out of the replication: the gradient-boosted model, the per-phase AUC, the calibration
  table, the weight table, the bootstrap interval and the model file. The README warns that "A
  reproduced number is a reproduced number. It is not evidence that the evaluator is good." The
  replication runs on Linux only and has not been run on Windows. `models/registry.json` stays
  empty. `lib/agents.js` and the data generator are not ported. Not re-run by
  `npm run repro:historical`.

### G1: calculator against the simulator

- **Asked:** does @smogon/calc predict the damage the simulator actually deals, for turn-one
  single-hit moves, with the simulator's state fed to the calculator by a corrected bridge
  (`lib/calcbridge.js`) and, for comparison, a naive one.
- **Result** (`round2/out_g1.txt`, corrected bridge): 1490 move cases (1136 Random Battle, 354
  hand-built OU and National Dex); 19 multi-hit skipped; "calc could not build: 8". Non-critical
  hits observed 6175, inside the calculator's roll set 6130 (99.27%), outside 45. Critical hits
  342, inside 342 (100.00%). Misses excluded 268. Distinct mismatching matchups: 5, for example
  Fickle Beam (sim 135, 134, 126, 124 against calc 59-70) and three Super Fang / Ruination cases
  where the calculator returned 0-0. Naive bridge (`round2/out_g1_naive_bridge.txt`): 5616 of 6175
  (90.95%) inside, 327 of 342 critical (95.61%), 51 mismatching matchups. Mismatch list:
  `round2/out_g_mismatches.json`.
- **Known defects:** single-hit, turn-one damage only. Eight cases the calculator could not
  build were counted here, not scored; elsewhere in round 2 such failures became zero damage
  (see "Defects that recur").
- **Stage 0:** ported to `packages/testkit/test/differential.test.ts` (the S0-09 test of
  calculator against simulator, with a known-mismatch list, a smoke tier and a full tier, a check
  that corrected mode scores strictly higher than naive mode, and tests that count unbuildable
  matchups instead of passing them). Re-run by `npm run repro:historical`
  (`exp/g_differential.js` against `out_g1.txt`).

### G2: poke-engine against the calculator and simulator

- **Asked:** how closely does the poke-engine's maximum-roll damage match the calculator's, in
  two builds of the engine.
- **Result** (`round2/out_g2.txt`; positions in `round2/data_g2_positions.json`): PyPI default
  build (Gen 4 feature), within 1 HP: `gen9ou` 115 of 180 (63.9%), `natdexag` 132 of 174 (75.9%),
  `randbats` 473 of 686 (69.0%); MCTS throughput 456,000 iterations per second single thread. Gen 9
  source build with Terastallization: `gen9ou` 145/180 (80.6%), `natdexag` 164/174 (94.3%),
  `randbats` 639/686 (93.1%); 414,000 iterations per second.
- **Known defects:** the Gen 9 half "comes from the separate source build described above and is
  not produced by a default run" (`round2/README.md`), and the PyPI default is "compiled with the
  Gen 4 feature". In `gen9ou` 30 of 180 cases (16.7%) are still off by more than 2% in the Gen 9
  build.
- **Stage 0:** historical (`exp/g2_dump.js`, `exp/g2_compare.py` and `data_g2_positions.json`);
  not ported, imported or imitated, and untested. Not re-run by `npm run repro:historical`.

### H: player-view tracker against ground truth

- **Asked:** does a tracker fed only the player's protocol stream agree with the simulator's true
  state at each decision point.
- **Result** (`round2/out_h.txt`): `gen9randombattle`, 60 games, 1143 decision points: own active
  HP exact, opposing active HP within 1 point, status, stat stages, weather, hazards and "revealed
  moves are a subset of the true moves" all 1143/1143 (100.0%); handler errors 0. `gen9ou`, 20
  games, 399 points: all 399/399. `gen9nationaldexag`, 20 games, 373 points: all 373/373. Still
  hidden when games ended (Random Battle): opposing Pokemon never seen 18/360 (5%), moves
  unrevealed 976/1434 (68%), item unknown 185/342 (54%), ability unknown 266/342 (78%).
- **Known defects:** the checks are only those listed, on random play only. Every row is 100%,
  so the output alone does not show that each check could ever fail; the Stage 0 test adds that
  requirement.
- **Stage 0:** ported to `packages/testkit/test/tracker.test.ts` (the S0-10 test of the tracker
  against the simulator on seeded random play; it also requires that each check could fail
  somewhere in the sample and that a tracker fed the other side's stream does fail). Re-run by
  `npm run repro:historical` (`exp/h_observable.js` against `out_h.txt`).

### Upstream log-alias reproduction

- **Asked:** a minimal reproduction for the pokemon-showdown issue behind B1: the log array of
  a restored battle is the same array as its source's.
- **Result:** it prints one line. The only captured copy is in the clean-checkout log
  (`round2/out_run_all_clean_checkout.log`): "same array: true | original log grew from 22 to 38".
  There is no separate output file.
- **Known defects:** none recorded in the bundle.
- **Stage 0:** `exp/upstream_log_alias_repro.js` was copied unchanged to `docs/upstream/`
  with an issue draft. Not re-run by `npm run repro:historical`.

### run_all.sh: the round-2 runner

- **Asked:** re-run every round-2 experiment and rewrite the `out_*.txt` files.
- **Result:** the clean-checkout run (`round2/out_run_all_clean_checkout.log`) shows `exit 0` for
  seven steps, then "out_a.txt:16", "out_b.txt:35" and "no assertion failures". The README says
  every non-timing line of seven outputs matched the first capture (`round2/README.md`,
  "Clean-checkout verification").
- **Known defects: it could not fail.** In `round2/run_all.sh`: line 5 sets `set -u`
  but not `set -e`; the `run` function (line 6) runs each script in a subshell, writes
  "exit N" into the output file and ends with `tail -1`, so a failing script does not change the
  runner's status; lines 14, 16 to 18, 20, 22, 24 to 29 and 31 (upstream repro, F data and
  training, the G2 dump and Gen 9 comparison, the E matches and summary) run without any check
  at all; line 21 turns a failing G2 comparison into "poke-engine not installed; skipped"; and
  the last line (32) ends in `grep -l ... && echo ... || echo "no assertion failures"`, which
  exits 0 whichever branch runs, so the script's own exit status is always 0. A failure showed
  only as printed text, never in the exit status: "exit N" for the seven steps that `tail -1`
  prints (`out_run_all_clean_checkout.log:2-14` shows them), or "ASSERTION FAILURES ABOVE" when
  an `out_*.txt` holds "ASSERT FAIL". It also only counts `ok:` lines and does not compare the
  count with an expected one.
- **Stage 0:** historical; not ported, imported or imitated. Its replacement is
  `scripts/repro.mjs` (`npm run repro`), whose self-test requires a non-zero exit when a step
  fails (`docs/decisions/0011-reproduction-runner-and-boundary-check.md`).

### Supporting files in the round-2 bundle

`lib/common.js` (create, snapshot, restore, legal actions, step), `lib/teams.js` (fixture teams),
`lib/search.js` (one-turn evaluation and a matrix solver), `lib/calcbridge.js` (calculator
adapter, naive and corrected) and `lib/agents.js` (features, policies, game loop) are libraries
for the experiments above, not experiments. `lib/search.js` and `lib/agents.js` carry the defects
listed above and are historical. `package.json`, `package-lock.json` and `requirements.txt` pin
the environment. `round2/out_round1_rerun_diff.txt` is described under Round 1.

## Round 3

Small experiments that used the round-2 bundle read-only as a library (`round3/README.md`,
setting `BATTLELENS_R2`). Scripted players, full information, Random Battle only except T4.
`round3/README.md` lists known defects of `lib/arena.js` ("kept as history; do not build on it
unchanged"): a calculator failure is caught and scored as zero damage; play continues after a
recorded choice error; players are handed the whole battle, not a player view; players never
Terastallize; match intervals are computed per game, not per pair. In Gen 6 and 7 the players
Mega Evolve and use Z-Moves whenever offered; nobody uses Tera or Dynamax.

Stage 0 did not port, test or re-run anything in round 3. Round 3 is preserved only.

### T1: transfer to other generations

- **Asked:** does a Gen 9 Random Battle evaluator transfer to other generations' Random Battle.
- **Result** (`round3/out/t_transfer.txt`): trained on 2,400 Gen 9 games; targets have 700
  training and 300 held-out games. Log-loss of the transferred 17-feature model against an
  in-format one: Gen 8 0.5208 against 0.5176, gap +0.0032 [-0.0052, +0.0128]; Gen 7 (Mega and Z)
  0.5101 against 0.5145, gap -0.0044 [-0.0127, +0.0018]; Gen 6 (Mega) 0.5132 against 0.5125, gap
  +0.0007 [-0.0054, +0.0060]. Transferred model against an HP-only model: Gen 8 +0.0054 [-0.0077,
  +0.0162], Gen 7 +0.0152 [+0.0063, +0.0237], Gen 6 +0.0134 [+0.0058, +0.0207].
- **Known defects:** full-information features and `lib/arena.js` (see above); the Gen 9 row
  repeats the source model against itself. Data from `exp/t_gen_data.js`.
- **Stage 0:** preserved only; untested.

### T2: mixed-opponent training

- **Asked:** does training on a mix of opponents fix the round-2 loss under a distribution shift.
- **Result** (`round3/out/t_transfer.txt`): on the eps 0.6 test, mixed training gained
  +0.0110 [+0.0021, +0.0203] over single-policy training; mixed 17 features against HP only
  +0.0050 [-0.0061, +0.0172]. On an unseen heuristic policy, mixed-training gain -0.0028 [-0.0069,
  +0.0015]; mixed 17 features against HP only +0.0135 [+0.0086, +0.0185].
- **Known defects:** as T1; the intervals are game-level bootstrap intervals.
- **Stage 0:** preserved only; untested.

### T3: arena throughput, storage, determinism

- **Asked:** how many scripted games per second, how much storage per game, whether a compact
  record replays exactly, and whether a switch-aware heuristic beats max-damage.
- **Result** (`round3/out/t_arena.txt`): serial 600 games in 22.3 s = 26.9 games/s, 741 decision
  points/s; two processes 16.3 s = 36.8 games/s, speed-up 1.37x, every game identical to the
  serial run. Storage per game: full log 8.0 KB raw, 1.58 KB gzipped; compact record 0.79 KB
  gzipped. Replay: 200 of 200 identical, 20.1 ms per game. Heuristic vs max-damage: won 206/400
  (51.5%, Wilson 95% [46.6, 56.4]); pairs 14, 8, 178 split. Choice errors recorded: 0 in 16506
  decision points.
- **Known defects:** the `lib/arena.js` defects above; timings are not reproducible; the match
  interval is per game, not per pair (README).
- **Stage 0:** preserved only. Stage 0's own throughput benchmark is separate (`bench/suites/throughput`).

### T4: determinism and replay in four formats

- **Asked:** are games deterministic and replayable from a compact record in four formats, and
  how many calculator exceptions would the helper have hidden.
- **Result** (`round3/out/t_arena_formats.txt`, 100 games per format): re-run identical 100/100
  and replay 100/100 in all four. `gen9randombattle`: 26704 `calculate()` calls, 0 threw, 154
  `Pokemon()` constructions threw ("Cannot read properties of undefined (reading 'hp')").
  `gen7randombattle`: 25458 calls, 296 constructions threw; mega 84, z-move 38.
  `gen9ou`: 24860 calls, 0 threw. `gen9nationaldexag`: 22562 calls, 0 threw; mega 193, z-move 78.
- **Known defects:** this entry is the evidence for the cosmetic-forme defect in "Defects that
  recur". The helper would have scored all of those constructions as zero damage.
- **Stage 0:** preserved only; untested.

### Audit of round-2 Experiment E's masked errors

- **Asked:** how often did the two silent fallbacks (choice replaced, evaluation scored as a
  loss) actually fire in round-2 E games.
- **Result** (`round3/out/audit_masked_errors.txt`, re-playing 250 games): max-damage vs random,
  100 games, 0 masked choice errors in 2897 steps; `search_hp` vs max-damage, 50 games, 0 in 1884
  steps, 0 of 69652 evaluations NaN; `search_hp_om`, 50 games, 0 in 1907 steps, 0 of 38526;
  `search_lr_om`, 50 games, 0 in 1640 steps, 0 of 31446. In total 0 failed choices in 250 games
  and 0 `NaN` in 139,624 evaluations over the 150 search games.
- **Known defects:** it audits 4 of E's 6 match-ups (`exp/audit_masked_errors.js:14`) and a
  sample of games from each; the two learned-against-HP match-ups (the two runs stopped early)
  were not re-played. For max-damage against random the output reads "0 of 0" evaluations, so
  the `NaN` path could not fire in those 100 games. It says nothing about the calculator's
  zero-damage path, which T4 counts instead. It does not remove the design defect of E, only
  shows the fallbacks did not fire in the games it re-played.
- **Stage 0:** preserved only.

### Data generation (`t_gen_data.js`)

- **Asked:** generate seeded self-play data for the T1 and T2 datasets.
- **Result** (`round3/out/gen_*.txt`): Gen 9 max-damage eps 0.2, 3000 games, 55990 rows; Gen 9
  eps 0.6, 800 games, 22719 rows; Gen 9 heuristic eps 0.1, 600 games, 10636 rows; Gen 8, 7, 6
  eps 0.2, 1000 games each with 18475, 19547 and 19490 rows. All report choice errors 0.
  Gen 6: mega uses 961; Gen 7: mega 827, z-move 478.
- **Known defects:** `lib/arena.js` defects above. The datasets are in `round3/data/`.
- **Stage 0:** preserved only.
