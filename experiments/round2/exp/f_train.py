"""Experiment F (step 2) — does a small model beat 'remaining HP' at predicting who wins?
Train on games 0-2399 (eps=0.2 max-damage self-play), test on held-out games 2400-2999 and on a
shifted distribution (800 games, eps=0.6). Splits are BY GAME so positions from one game never straddle train/test."""
import json, numpy as np, pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import log_loss, roc_auc_score, brier_score_loss, accuracy_score
main = pd.read_csv('data_f_main.csv'); shift = pd.read_csv('data_f_shift.csv')
FEATS = [c for c in main.columns if c not in ('game', 'turn', 'n_states', 'p1_win')]
def aug(df):  # antisymmetric augmentation: the same position seen from p2 has negated features and flipped label
    X = df[FEATS].values; y = df['p1_win'].values
    return np.vstack([X, -X]), np.concatenate([y, 1 - y]), np.concatenate([df['game'].values, df['game'].values])
tr = main[main.game < 2400]; te = main[main.game >= 2400]
Xtr, ytr, _ = aug(tr); Xte, yte, gte = aug(te); Xsh, ysh, _ = aug(shift)
HP = [FEATS.index('hp_sum'), FEATS.index('alive')]
models = {
  'constant 50%': None,
  'logistic: HP + alive only (2 features)': ('lr', HP),
  f'logistic: all {len(FEATS)} features': ('lr', list(range(len(FEATS)))),
  f'gradient-boosted trees: all {len(FEATS)} features': ('gb', list(range(len(FEATS)))),
}
def fit(kind, cols):
    if kind == 'lr': m = LogisticRegression(fit_intercept=False, C=1.0, max_iter=2000)
    else: m = HistGradientBoostingClassifier(max_depth=4, max_iter=200, learning_rate=0.06, random_state=0)
    m.fit(Xtr[:, cols], ytr); return m
def score(m, cols, X, y):
    p = np.full(len(y), 0.5) if m is None else m.predict_proba(X[:, cols])[:, 1]
    return log_loss(y, p), brier_score_loss(y, p), (roc_auc_score(y, p) if m is not None else 0.5), accuracy_score(y, p > 0.5), p
print(f"train: {tr.game.nunique()} games / {len(tr)} positions; test: {te.game.nunique()} games / {len(te)} positions; shifted test: {shift.game.nunique()} games / {len(shift)} positions")
print(f"{'model':52s} {'log-loss':>9s} {'Brier':>7s} {'AUC':>6s} {'acc':>6s} | shifted: {'log-loss':>9s} {'AUC':>6s} | train log-loss")
fitted = {}
for name, spec in models.items():
    if spec is None: m, cols = None, []
    else: m = fit(*spec); cols = spec[1]
    fitted[name] = (m, cols)
    ll, br, auc, acc, p = score(m, cols, Xte, yte); ll2, _, auc2, _, _ = score(m, cols, Xsh, ysh); ll0 = score(m, cols, Xtr, ytr)[0]
    print(f"{name:52s} {ll:9.4f} {br:7.4f} {auc:6.3f} {acc:6.3f} |          {ll2:9.4f} {auc2:6.3f} | {ll0:.4f}")
# by game phase (fraction of the game elapsed), test set, un-augmented rows
te2 = te.copy(); te2['phase'] = pd.cut(te2.groupby('game').cumcount() / te2.n_states, [-0.01, 0.25, 0.5, 0.75, 1.0], labels=['first quarter', 'second quarter', 'third quarter', 'last quarter'])
print("\nAUC by phase of the game (held-out games):")
for name in list(models)[1:]:
    m, cols = fitted[name]; row = []
    for ph in te2.phase.cat.categories:
        d = te2[te2.phase == ph]; p = m.predict_proba(d[FEATS].values[:, cols])[:, 1]; row.append(f"{ph} {roc_auc_score(d.p1_win, p):.3f}")
    print(f"  {name:52s} " + " | ".join(row))
# calibration of the full logistic model
m, cols = fitted[f'logistic: all {len(FEATS)} features']; p = m.predict_proba(Xte[:, cols])[:, 1]
print("\ncalibration, logistic all-features (held-out): predicted bin -> observed win rate (n)")
for lo in np.arange(0, 1, 0.1):
    k = (p >= lo) & (p < lo + 0.1)
    if k.sum(): print(f"  {lo:.1f}-{lo+0.1:.1f}: {yte[k].mean():.3f} (n={k.sum()})")
w = m.coef_[0]
print("\nstandardised weights (weight x feature sd), largest first:")
sd = Xtr.std(axis=0)
for i in np.argsort(-np.abs(w * sd)): print(f"  {FEATS[i]:12s} {w[i]*sd[i]:+.3f}   (raw {w[i]:+.3f})")
# game-level bootstrap CI for the log-loss improvement of full LR over HP-only LR
mh, ch = fitted['logistic: HP + alive only (2 features)']
ph = mh.predict_proba(Xte[:, ch])[:, 1]
eps = 1e-12; li = -(yte*np.log(p+eps)+(1-yte)*np.log(1-p+eps)); lh = -(yte*np.log(ph+eps)+(1-yte)*np.log(1-ph+eps))
games = np.unique(gte); rng = np.random.default_rng(0); diffs = []
per = pd.DataFrame({'g': gte, 'd': lh - li}).groupby('g').d.agg(['sum', 'count'])
for _ in range(2000):
    s = per.sample(len(per), replace=True, random_state=int(rng.integers(1 << 31))); diffs.append(s['sum'].sum() / s['count'].sum())
print(f"\nlog-loss gain of all-features logistic over HP-only: {np.mean(lh - li):.4f}, 95% game-level bootstrap CI [{np.percentile(diffs, 2.5):.4f}, {np.percentile(diffs, 97.5):.4f}]")
json.dump({'features': FEATS, 'weights_all': w.tolist(), 'weights_hp': dict(zip(['hp_sum', 'alive'], mh.coef_[0].tolist()))}, open('model_f_logistic.json', 'w'), indent=1)
