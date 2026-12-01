# BattleLens round-3 supplement experiments

Small experiments behind "BattleLens — Supplemental Assessment: Training Data, Arena and Strategic Learning" (27 November 2026).
New code only. The round-2 bundle is used READ-ONLY as a library and is not modified.

## Setup

1. Unzip `battlelens-round2-experiments.zip` somewhere and run `npm ci` in it.
2. Point this bundle at it (PowerShell: `$env:BATTLELENS_R2="C:\path\to\round2"`; bash: `export BATTLELENS_R2=/path/to/round2`).
3. Python 3.13 with numpy 2.5.3, pandas 3.0.5, scikit-learn 1.9.1 (versions used here).

## Reproduce (about 10 minutes on 2 slow cores)

    node exp/t_gen_data.js gen9randombattle maxdmg    0.2 0     3000 data/g9_maxdmg02.csv
    node exp/t_gen_data.js gen9randombattle maxdmg    0.6 5000  800  data/g9_maxdmg06.csv
    node exp/t_gen_data.js gen9randombattle heuristic 0.1 20000 600  data/g9_heuristic01.csv
    node exp/t_gen_data.js gen8randombattle maxdmg    0.2 0     1000 data/g8_maxdmg02.csv
    node exp/t_gen_data.js gen7randombattle maxdmg    0.2 0     1000 data/g7_maxdmg02.csv
    node exp/t_gen_data.js gen6randombattle maxdmg    0.2 0     1000 data/g6_maxdmg02.csv
    python exp/t_transfer.py          # T1 transfer and T2 mixed-opponent training  -> out/t_transfer.txt
    node exp/t_arena.js               # T3 throughput, storage, determinism, baseline match -> out/t_arena.txt
    node exp/audit_masked_errors.js   # audit of round-2 Experiment E's silent fallbacks -> out/audit_masked_errors.txt
    node exp/t_arena_formats.js       # T4 determinism and replay in four formats; calculator failures counted -> out/t_arena_formats.txt

Run `python exp/t_transfer.py` from this directory (it reads `data/`).

## Files

| File | Purpose |
| --- | --- |
| lib/arena.js | Generation-parameterised features and policies, a game loop that returns a compact reproducible record and RECORDS errors, and a replayer |
| exp/t_gen_data.js | Self-play data generation for any random-battle format |
| exp/t_transfer.py | T1 (cross-generation transfer) and T2 (mixed-opponent training) with game-level bootstrap intervals |
| exp/t_arena.js | T3: serial vs two-process throughput, storage per game, exact replay, heuristic-vs-max-damage paired match |
| exp/audit_masked_errors.js | Re-plays 250 round-2 Experiment E games with counters on the two silent-fallback paths |
| exp/t_arena_formats.js | T4 (added with the final amendments): 100 games each in gen9randombattle, gen7randombattle, gen9ou and gen9nationaldexag, run twice and replayed from the compact record; counts every calculator exception the helper would have hidden |
| out/*.txt | Captured output of the runs reported in the document |
| data/*.csv | The generated datasets (seeded; regenerable) |

## Known defects in lib/arena.js (kept as history; do not build on it unchanged)

- A calculator failure is caught and scored as zero damage. T4 counted 154 (Gen 9) and 296 (Gen 7) failed `Pokemon()` constructions in 100 Random Battle games each, from cosmetic formes the calculator cannot build by the simulator's name.
- Play continues after a recorded choice error.
- Players are handed the whole battle, not a player view.
- Players never Terastallize.
- Match intervals are computed per game, not per pair.

## Caveats

Scripted players, full information. Random Battle only, except T4, which also runs Gen 9 OU and National Dex AG on the round-2 fixture teams. In Gen 6/7 the players Mega Evolve and use Z-Moves whenever offered;
nobody uses Tera or Dynamax. Game content is seeded and reproduces exactly on the same package versions; timings do not.
