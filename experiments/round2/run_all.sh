#!/bin/sh
# Re-runs every round-2 experiment and rewrites the out_*.txt files.
# Quick set (about 20 minutes on 2 slow cores): sh run_all.sh
# Including the head-to-head matches (hours):   sh run_all.sh --matches
set -u
run() { name=$1; shift; echo ">> $name"; ( "$@" > "out_$name.txt" 2>&1; echo "exit $?" >> "out_$name.txt" ); tail -1 "out_$name.txt"; }
run a  node exp/a_formats.js
run b  node exp/b_state.js
run b6 node exp/b6_follow.js
run c  node exp/c_search_perf.js
run g1 node exp/g_differential.js
run g1_naive_bridge node exp/g_differential.js --naive
run h  node exp/h_observable.js
node exp/upstream_log_alias_repro.js
# F: data, then training (needs python3 with numpy, pandas, scikit-learn)
node exp/f_gen_data.js 0 3000 0.2 data_f_main.csv  > out_f_gen1.txt 2>&1
node exp/f_gen_data.js 5000 800 0.6 data_f_shift.csv > out_f_gen2.txt 2>&1
python3 exp/f_train.py > out_f_train.txt 2>&1
# G2: needs poke-engine. Default PyPI build first, then (optional) a Gen 9 source build passed as a directory.
node exp/g2_dump.js
python3 exp/g2_compare.py "PyPI default build (gen4 feature)" > out_g2.txt 2>&1 || echo "poke-engine not installed; skipped" > out_g2.txt
[ -n "${POKE_ENGINE_GEN9_DIR:-}" ] && python3 exp/g2_compare.py "source build, gen9 + terastallization" "$POKE_ENGINE_GEN9_DIR" >> out_g2.txt 2>&1
if [ "${1:-}" = "--matches" ]; then
  node exp/e_matches.js maxdmg random 0 150 out_e_maxdmg_vs_random.csv
  node exp/e_matches.js search_hp maxdmg 1000 150 out_e_searchhp_vs_maxdmg.csv
  node exp/e_matches.js search_hp_om maxdmg 1000 150 out_e_searchhpom_vs_maxdmg.csv
  node exp/e_matches.js search_lr_om maxdmg 1000 150 out_e_searchlrom_vs_maxdmg.csv
  node exp/e_matches.js search_lr search_hp 2000 50 out_e_searchlr_vs_searchhp.csv
  node exp/e_matches.js search_lr_om search_hp_om 3000 120 out_e_searchlrom_vs_searchhpom.csv
fi
python3 exp/e_summary.py > out_e_summary.txt
grep -c "  ok:" out_a.txt out_b.txt; grep -l "ASSERT FAIL" out_*.txt && echo "ASSERTION FAILURES ABOVE" || echo "no assertion failures"
