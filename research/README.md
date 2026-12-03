# Research track

BattleLens has two tracks on one core. The application track (the packages under `packages/`) is what
a user's analysis will come from. The research track, in this folder, is where search and learning
are tried out. Research output does not reach a user-facing recommendation until it has passed a
promotion rule. Stage 0 has no promotion rule and promotes nothing, so here that means two things:

- This folder is isolated. Nothing under `packages/`, `bench/` or `scripts/` imports from it;
  `npm run check:boundaries` fails on a relative import that leads here.
- The model registry, `models/registry.json`, is an empty list. No model, weight file or trained
  artifact is committed outside the preserved bundles under `experiments/`. The one that is there,
  `experiments/round2/model_f_logistic.json`, is round 2's own output, kept as history and read by
  nothing.

| Folder | Contents |
| --- | --- |
| `ml/` | One replication of a round-2 result, in Python. Linux only. See `ml/README.md` |

Stage 0 allows exactly that one replication. No other model is trained here, no neural network, and
nothing that needs a GPU. See `docs/decisions/0012-research-isolation-and-the-evaluator-replication.md`.
