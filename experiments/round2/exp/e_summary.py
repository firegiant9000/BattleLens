"""Experiment E — summarise head-to-head results with Wilson 95% intervals and a paired sign test."""
import csv, math, glob
from math import comb
def wilson(w, n, z=1.96):
    p = w / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return c - h, c + h
def sign_p(a, b):  # two-sided exact sign test on pairs swept by A vs pairs swept by B
    n = a + b
    if n == 0: return 1.0
    k = min(a, b); return min(1.0, 2 * sum(comb(n, i) for i in range(k + 1)) / 2 ** n)
names = {'maxdmg_vs_random': 'max-damage vs random', 'searchhp_vs_maxdmg': '1-turn search, worst-case opponent, HP eval vs max-damage',
         'searchhpom_vs_maxdmg': '1-turn search, opponent model, HP eval vs max-damage', 'searchlrom_vs_maxdmg': '1-turn search, opponent model, learned eval vs max-damage',
         'searchlr_vs_searchhp': 'learned eval vs HP eval (both: worst-case opponent)', 'searchlrom_vs_searchhpom': 'learned eval vs HP eval (both: opponent model)',
         'searchlr_vs_maxdmg': '1-turn search, worst-case opponent, learned eval vs max-damage'}
print(f"{'match-up (first agent is A)':72s} {'games':>5s} {'A wins':>7s} {'95% interval':>14s}  pairs A/B/split  sign-test p")
for f in sorted(glob.glob('out_e_*.csv')):
    rows = list(csv.DictReader(open(f)))
    if not rows: continue
    s = [float(r['a_as_p1_result']) + float(r['a_as_p2_result']) for r in rows]
    w = sum(s); n = 2 * len(rows); a = sum(1 for x in s if x == 2); b = sum(1 for x in s if x == 0)
    lo, hi = wilson(w, n); key = f[len('out_e_'):-4]
    print(f"{names.get(key, key):72s} {n:5d} {100*w/n:6.1f}% [{100*lo:5.1f}, {100*hi:5.1f}]  {a:3d}/{b:3d}/{len(rows)-a-b:3d}   {sign_p(a, b):.2g}")
print("\nAll agents see both teams (oracle information). The opponent model is the opponent's actual policy, so those rows are an upper bound for opponent modeling.")
print("The learned evaluator was trained on games between max-damage players, i.e. on this opponent's own distribution.")
