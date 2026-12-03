# Preserved experiments (read-only)

This folder holds the three rounds of experiments that came before the BattleLens repository,
exactly as they were delivered. It is history, not source code.

**Never modify, reformat, regenerate or delete anything in `round1/`, `round2/` or `round3/`.**
That includes re-running a script in place: several of them write their output next to themselves.
To re-run one, copy the folder somewhere else first, which is what `npm run repro:historical` does.

| Folder | Source archive | SHA-256 of the archive | Files |
| --- | --- | --- | --- |
| `round1/` | `battlelens-experiments.zip` | `a213f577a79a98f500edb3a63e939d48dba289630b8ce472e1d5594d1a0c0720` | 14 |
| `round2/` | `battlelens-round2-experiments.zip` | `7e05ead6e54acf35fb81eba7eaa032aca1c0fa704942ef6875eca34dbb47c760` | 51 |
| `round3/` | `battlelens-round3-supplement.zip` | `051d8902391b85b626443f868084e7ce89a91af711494b9f62dd3b92f2700135` | 23 |

Each archive was unpacked without changing any file's bytes. The round-3 archive wrapped its contents
in a single folder, `battlelens-r3-supplement/`; that wrapper was dropped so that `round3/` has the
same shape as `round2/` (`lib/`, `exp/`, `out/`, `data/`). The round-3 archive used is the amended
one that includes Experiment T4 (`exp/t_arena_formats.js`). See `docs/decisions/0002-preserved-experiments.md`.

## Integrity

`MANIFEST.sha256` lists the SHA-256 of every file in the three folders, 88 in total. It was written
once and is never regenerated.

    npm run verify:preserved

fails if any listed file is modified or missing, or if any file appears that the manifest does not
list. The same check can be made without this repository's code, from inside this folder:

    sha256sum -c MANIFEST.sha256

Git is told not to touch these bytes: `.gitattributes` marks `experiments/**` as `-text`, so no
line-ending conversion happens on checkout or commit on any operating system.

## What may read this folder

- `scripts/verify-preserved.mjs`, which only reads.
- `npm run repro:historical`, which copies `round2/` to a temporary folder and runs there.
- The `research/ml` replication, which reads two round-2 data files and writes nothing here.

Nothing under `packages/`, `bench/` or `scripts/` imports code from here.

## Do not build on this code

Several of these scripts are sound and were ported into the tested packages. Several have known
defects and are kept only as a record: failed evaluations scored as losses, failed choices replaced
silently, calculator failures scored as zero damage, players that were handed information a real
player does not have, and a shell runner (`round2/run_all.sh`) that could not fail.
`docs/EXPERIMENT_LOG.md` lists each experiment with its result and its defects.
