# 0002. How the experiment bundles are preserved

Date: 2026-11-30. Status: accepted.

## Context

S0-03 asks for the three experiment archives to be unpacked unchanged into `experiments/round1`,
`round2` and `round3`, with a hash manifest over every file and a verification script. Three details
were left open.

1. Two copies of the round-3 archive were supplied. They hold the same files byte for byte, except
   that the later one has an updated `README.md` and adds Experiment T4 (`exp/t_arena_formats.js`,
   `out/t_arena_formats.txt`). The later one also wraps everything in a folder, `battlelens-r3-supplement/`.
2. What exactly the manifest covers.
3. How the manifest is produced, given that nothing under `experiments/` may be regenerated.

## Decision

1. The later round-3 archive is preserved (SHA-256 `051d8902…2700135`), because the handoff describes
   round 3 as containing T1 to T4. Its wrapper folder is dropped, so `experiments/round3/lib/arena.js`
   exists at the path the handoff uses. No file's bytes are changed. The earlier archive is not kept.
2. `MANIFEST.sha256` lists every file under `round1/`, `round2/` and `round3/`: 88 files. It does not
   list itself or `experiments/README.md`, which are this repository's own files. Verification fails on
   a modified file, a missing file, a file the manifest does not list, or any entry directly under
   `experiments/` other than the three folders, the manifest and the README.
3. `node scripts/verify-preserved.mjs --init` writes the manifest and refuses to run when one already
   exists. It was run once. Lines are `<sha256>  <path>` with forward slashes, sorted by path, so
   `sha256sum -c MANIFEST.sha256` gives an independent check.

## Consequences

- A file under `experiments/` cannot change without CI failing, including a line-ending conversion.
  `.gitattributes` marks `experiments/**` as `-text` so Git does not make that conversion.
- The verification test works on a temporary copy of `experiments/` (about 17 MB), so the test never
  writes inside the preserved folder.
- If a bundle ever has to be replaced, that is a deliberate act: delete the manifest in the same commit,
  run `--init`, and record why in a new decision.
