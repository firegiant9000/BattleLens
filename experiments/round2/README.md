# BattleLens round-2 experiments

Code, seeds and captured output behind section 7 of "BattleLens — Second-Round Technical Investigation and Revised Assessment" (26 November 2026).

## Environment used

2 virtual cores at 2.1 GHz, Linux, Node 22.23.5, Python 3.13.
Exact npm versions are pinned in `package.json` and `package-lock.json`:
pokemon-showdown 0.11.11, @smogon/calc 0.12.0, @pkmn/client 0.7.4, @pkmn/protocol 0.7.4, @pkmn/data 0.11.0, @pkmn/dex 0.11.0.
Python: numpy, pandas, scikit-learn, poke-engine 0.0.48.

## Setup

    npm ci
    pip install -r requirements.txt          # poke-engine needs a Rust toolchain
    sh run_all.sh                            # quick set, about 20 minutes on 2 slow cores
    sh run_all.sh --matches                  # also re-plays Experiment E (hours)

Gen 9 build of poke-engine for the second half of G2 (the PyPI default is compiled with the Gen 4 feature):

    git clone https://github.com/pmariglia/poke-engine && cd poke-engine/poke-engine-py   # commit f7b147f used here
    pip install maturin && maturin build --release --no-default-features --features poke-engine/terastallization
    pip install --target /some/dir ../target/wheels/poke_engine-*.whl
    POKE_ENGINE_GEN9_DIR=/some/dir sh run_all.sh

## Files

| Script | Output | Experiment |
| --- | --- | --- |
| exp/a_formats.js | out_a.txt | A: one wrapper across Gen 9 OU, National Dex OU, National Dex AG, Random Battle |
| exp/b_state.js | out_b.txt | B1 shared-log bug, B1b the round-1 "Infinite loop", B2 clone property test, B3 named mechanics, B4 field ablation, B5 costs |
| exp/b6_follow.js | out_b6.txt | B6: following a real battle by per-step RNG re-rolls |
| exp/c_search_perf.js | out_c.txt | C: throughput, brute-force reference, anytime search under three elimination rules |
| exp/e_matches.js, exp/e_summary.py | out_e_*.csv, out_e_summary.txt | E: paired head-to-head matches |
| exp/f_gen_data.js, exp/f_train.py | data_f_*.csv, out_f_train.txt, model_f_logistic.json | F: small learned evaluator |
| exp/g_differential.js | out_g1.txt, out_g1_naive_bridge.txt, out_g_mismatches.json | G1: @smogon/calc vs simulator |
| exp/g2_dump.js, exp/g2_compare.py | data_g2_positions.json, out_g2.txt | G2: poke-engine vs calculator and simulator |
| exp/h_observable.js | out_h.txt | H: player-view tracker vs ground truth |
| exp/upstream_log_alias_repro.js | (prints one line) | Minimal reproduction for the pokemon-showdown log-aliasing issue |
| lib/common.js | | create / snapshot / restore / legal actions / step, seeded helpers, assertions |
| lib/teams.js | | Fixture teams (written for testing; not real tournament teams) |
| lib/search.js | | one-turn evaluation, forced-switch settling, regret-matching matrix solver |
| lib/calcbridge.js | | simulator -> @smogon/calc adapter (naive and corrected) |
| lib/agents.js | | features, max-damage policy, search policies, game loop |
| out_round1_rerun_diff.txt | | Line-level diff of the six round-1 scripts re-run against the same versions |

## What is deterministic

All game content is seeded (battle seeds, team generation, policy randomness), so assertion results, match outcomes, the F dataset and model
weights reproduce exactly on the same package versions. Anything measured in milliseconds does not. In particular:

- `out_c.txt` was captured on an idle machine from a clean checkout (see below). Its throughput lines and the evaluations-per-budget in C6 will differ on other hardware.
- Experiment E's two "learned vs HP" runs were stopped early (100 and 240 games); the CSVs hold exactly what was played.

## Clean-checkout verification

The bundle was unzipped into an empty directory, installed with `npm ci`, and `sh run_all.sh` was run end to end (`out_run_all_clean_checkout.log`).
Every non-timing line of out_a, out_b, out_b6, out_g1, out_h, out_f_train and out_e_summary matched the first capture.
The Gen 9 half of `out_g2.txt` comes from the separate source build described above and is not produced by a default run.

## Assertions

Scripts print `ok:` / `ASSERT FAIL:` lines and set a non-zero exit code on failure. `run_all.sh` ends by counting them.
Captured here: out_a.txt 16 ok, out_b.txt 35 ok, no failures.

## Caveats

Every agent in E and F sees both teams. Opposing "worlds" in C differ only by item and spreads. Teams are fixtures.
Nothing here was run in a browser, against a human, or against another project's bot.
