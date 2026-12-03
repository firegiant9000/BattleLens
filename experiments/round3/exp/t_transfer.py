"""Supplement experiments T1 (cross-format transfer) and T2 (training on mixed opponents) for the small evaluator.
All splits are by game. Intervals are game-level bootstrap (2,000 resamples) on per-position log-loss differences."""
import numpy as np, pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
def load(p): return pd.read_csv('data/' + p)
g9 = load('g9_maxdmg02.csv'); FEATS = [c for c in g9.columns if c not in ('game', 'turn', 'n_states', 'p1_win')]
HP = [FEATS.index('hp_sum'), FEATS.index('alive')]; ALL = list(range(len(FEATS)))
def aug(df):
    X = df[FEATS].values; y = df['p1_win'].values; g = df['game'].values
    return np.vstack([X, -X]), np.concatenate([y, 1 - y]), np.concatenate([g, g])
def fit(df, cols): X, y, _ = aug(df); return LogisticRegression(fit_intercept=False, C=1.0, max_iter=3000).fit(X[:, cols], y)
def losses(m, cols, df):
    X, y, g = aug(df); p = np.clip(m.predict_proba(X[:, cols])[:, 1], 1e-12, 1 - 1e-12)
    return -(y * np.log(p) + (1 - y) * np.log(1 - p)), g, roc_auc_score(y, p)
def boot(d, g, n=2000, seed=0):
    per = pd.DataFrame({'g': g, 'd': d}).groupby('g').d.agg(['sum', 'count']); rng = np.random.default_rng(seed); idx = np.arange(len(per)); out = []
    s, c = per['sum'].values, per['count'].values
    for _ in range(n): k = rng.choice(idx, len(idx)); out.append(s[k].sum() / c[k].sum())
    return np.percentile(out, 2.5), np.percentile(out, 97.5)

print("== T1: does a Gen 9 Random Battle evaluator transfer to other generations' Random Battle? ==")
src_tr = g9[g9.game < 2400]; m9_all = fit(src_tr, ALL); m9_hp = fit(src_tr, HP)
print(f"source: gen9randombattle, {src_tr.game.nunique()} training games. Target formats: 700 training / 300 held-out games each.")
print(f"{'target (held-out games)':26s} {'HP-only, in-format':>19s} {'17 feat, TRANSFERRED':>21s} {'17 feat, in-format':>19s} {'transfer gap (95% CI)':>30s} {'transferred vs HP-only (95% CI)':>34s}")
for name, f in [('gen9randombattle', None), ('gen8randombattle', 'g8_maxdmg02.csv'), ('gen7randombattle (Mega+Z)', 'g7_maxdmg02.csv'), ('gen6randombattle (Mega)', 'g6_maxdmg02.csv')]:
    if f is None: tr, te = src_tr, g9[g9.game >= 2400]
    else: d = load(f); tr, te = d[d.game < 700], d[d.game >= 700]
    mi_all = fit(tr, ALL); mi_hp = fit(tr, HP)
    l_hp, g, _ = losses(mi_hp, HP, te); l_tr, _, auc_tr = losses(m9_all, ALL, te); l_in, _, auc_in = losses(mi_all, ALL, te)
    gap = l_tr - l_in; gain = l_hp - l_tr; a, b = boot(gap, g); c, d2 = boot(gain, g)
    print(f"{name:26s} {l_hp.mean():19.4f} {l_tr.mean():14.4f} (AUC {auc_tr:.3f}) {l_in.mean():12.4f} (AUC {auc_in:.3f}) {gap.mean():+10.4f} [{a:+.4f}, {b:+.4f}] {gain.mean():+12.4f} [{c:+.4f}, {d2:+.4f}]")
print("transfer gap = transferred minus in-format log-loss (positive = transfer is worse). Last column positive = transferred model beats an in-format HP-only model.")

print("\n== T2: does training on mixed opponents fix the round-2 distribution-shift loss? ==")
a02 = g9; a06 = load('g9_maxdmg06.csv'); heur = load('g9_heuristic01.csv')
te02 = a02[a02.game >= 2400]; te06 = a06[a06.game >= 5600]
trainsets = {
  'A: max-damage eps 0.2 only (2,400 games)': a02[a02.game < 2400],
  'B: eps 0.2 (1,800) + eps 0.6 (600) = 2,400 games': pd.concat([a02[a02.game < 1800], a06[a06.game < 5600]]),
}
print(f"{'training set':52s} {'test eps0.2':>12s} {'test eps0.6':>12s} {'test UNSEEN heuristic policy':>30s}")
res = {}
for name, tr in trainsets.items():
    for label, cols in [('17 feat', ALL), ('HP-only', HP)]:
        m = fit(tr, cols); row = []
        for te in (te02, te06, heur): l, g, _ = losses(m, cols, te); row.append(l); res[(name, label, id(te))] = (l, g)
        print(f"{(name + ' / ' + label):52s} {row[0].mean():12.4f} {row[1].mean():12.4f} {row[2].mean():30.4f}")
for te, lab in [(te06, 'eps 0.6'), (heur, 'unseen heuristic policy')]:
    names = list(trainsets)
    lA, g = res[(names[0], '17 feat', id(te))]; lB, _ = res[(names[1], '17 feat', id(te))]; lH, _ = res[(names[0], 'HP-only', id(te))]
    a, b = boot(lA - lB, g); c, d2 = boot(lH - lB, g)
    print(f"on {lab}: mixed-training gain over single-policy training {np.mean(lA - lB):+.4f} [{a:+.4f}, {b:+.4f}]; mixed 17-feature vs HP-only {np.mean(lH - lB):+.4f} [{c:+.4f}, {d2:+.4f}]")
