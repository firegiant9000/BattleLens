"""Replication of the round-2 small evaluator (Experiment F, step 2).

Adapted from experiments/round2/exp/f_train.py. It fits the same two logistic models on the same
split and reports their log-loss on the held-out games and on the shifted sample. It reads the two
preserved data files and writes nothing: the original's model file is not produced.

The features are oracle features. Round 2 computed them from the full simulator state, and the games
were played by round 2's historical agents. This replication shows that the reported numbers can be
reproduced. It does not make the evaluator usable, and nothing outside research/ may depend on it.
"""

from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss

REPO_ROOT = Path(__file__).resolve().parents[2]
ROUND2 = REPO_ROOT / "experiments" / "round2"

# Columns of the data files that are not features.
NON_FEATURES = ("game", "turn", "n_states", "p1_win")
# The split is by game, so the positions of one game never fall on both sides of it.
FIRST_TEST_GAME = 2400
# The two features of the baseline model.
HP_ONLY = ("hp_sum", "alive")


def augment(frame: pd.DataFrame, features: list[str]) -> tuple[np.ndarray, np.ndarray]:
    """Add each position as seen from the other side: negated features, flipped label."""
    x = frame[features].to_numpy()
    y = frame["p1_win"].to_numpy()
    return np.vstack([x, -x]), np.concatenate([y, 1 - y])


def run(data_dir: Path = ROUND2) -> dict:
    main = pd.read_csv(data_dir / "data_f_main.csv")
    shift = pd.read_csv(data_dir / "data_f_shift.csv")
    if list(shift.columns) != list(main.columns):
        raise ValueError("data_f_shift.csv does not have the columns of data_f_main.csv")

    features = [column for column in main.columns if column not in NON_FEATURES]
    train = main[main.game < FIRST_TEST_GAME]
    test = main[main.game >= FIRST_TEST_GAME]
    x_train, y_train = augment(train, features)
    x_test, y_test = augment(test, features)
    x_shift, y_shift = augment(shift, features)

    column_sets = {
        "hp_only": [features.index(name) for name in HP_ONLY],
        "all_features": list(range(len(features))),
    }
    held_out = {}
    shifted = {}
    for name, columns in column_sets.items():
        model = LogisticRegression(fit_intercept=False, C=1.0, max_iter=2000)
        model.fit(x_train[:, columns], y_train)
        held_out[name] = float(log_loss(y_test, model.predict_proba(x_test[:, columns])[:, 1]))
        shifted[name] = float(log_loss(y_shift, model.predict_proba(x_shift[:, columns])[:, 1]))

    return {
        "features": features,
        "rows": int(len(main)),
        "train_games": int(train.game.nunique()),
        "train_rows": int(len(train)),
        "test_games": int(test.game.nunique()),
        "test_rows": int(len(test)),
        "shift_games": int(shift.game.nunique()),
        "shift_rows": int(len(shift)),
        "held_out": held_out,
        "shifted": shifted,
    }


if __name__ == "__main__":
    import json

    print(json.dumps(run(), indent=2))
