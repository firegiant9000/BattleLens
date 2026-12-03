# 0016. The historical re-run

Date: 2026-12-02. Status: accepted.

## Context

S0-16 asks for `npm run repro:historical`: five preserved round-2 scripts are run again on the pinned
packages and their output is compared with the output captured in round 2. The handoff fixes the
scripts, the captures, how the scripts find their packages, the version check and the normalisation.
A reference implementation came with it, verified on Linux only. This record covers what the handoff
and the reference leave open, and where the script in this repository differs from the reference.

## Decision

1. **Two files.** `scripts/repro-historical.mjs` is the command. `scripts/historical-normalize.mjs`
   holds the normalisation alone, so that its unit test imports one pure function. A three-line
   declaration file beside it gives the test its types.
2. **Options, not environment variables.** The reference read three environment variables. The
   command takes `--only <script>`, `--concurrency <n>` and `--source <folder>` instead, and `--list`
   to print the scripts and captures without running them, in the manner of `scripts/repro.mjs`. An
   unknown option, an `--only` that names none of the five scripts or is given twice, a missing
   source folder, and a capture that is unreadable or holds no output end with exit code 2 before
   anything runs. In the reference, an `--only` value that matched nothing ran no script and reported
   success, and a script that printed nothing matched an empty capture.
3. **Exit codes.** 0: every script exited 0 and matched. 1: a script did not exit 0, a normalised
   line differs, an installed version differs from its pin, or a package would be loaded from
   somewhere else (point 4). 2: the command could not run, which includes an error of the command
   itself, such as a copy that fails. Exit 1 therefore always means a result.
4. **The version check comes first, covers at least the six packages, and is followed by a check of
   what the scripts would load.** The installed version of `pokemon-showdown`, `@smogon/calc`,
   `@pkmn/client`, `@pkmn/protocol`, `@pkmn/data` and `@pkmn/dex` must equal the version in
   `experiments/round2/package.json`. One of the six missing from that file is a failure too, and so
   is any further package the file pins. That check reads the repository's `node_modules`. It does
   not show that a script loads from there: Node looks in every `node_modules` folder above a script
   before it looks at `NODE_PATH`, so a `node_modules` folder somewhere above the temporary directory
   would be used in place of the checked one. After the copy is made, the command therefore asks
   Node, from where the scripts are, which file each pinned package resolves to, and requires every
   answer to lie inside the repository's copy of that package. On either kind of difference no script
   is started. The review of this task found the gap by putting such a folder above the temporary
   directory; a test now does the same.
5. **One output file per script, for stdout and stderr together.** Round 2 captured with
   `> out_x.txt 2>&1`. The reference read two pipes and joined what arrived, which does not keep the
   order between the two streams. The command opens one file and gives it to the child as both
   streams, which is what the shell redirection did. Writes to a file are synchronous in Node on
   every system, so output written just before a `process.exit()` is not lost either.
6. **The scripts run in a copy, and the output files are outside it.** `experiments/round2` is copied
   to a new folder under the system's temporary directory; the scripts run with that copy as their
   working directory; their output goes to a sibling folder. The whole temporary folder is removed
   afterwards, also when a script fails. A folder that cannot be removed is reported on stderr and
   does not change the result. A script still running after 20 minutes is ended and counts as
   failed, so a hang cannot stall the command; the five take under a minute each. The limit is a
   guard, not a measurement: nothing is asserted about how long a script takes.
7. **What is printed for a failure.** The first differing line after normalisation, with its number,
   as captured and as re-run. For a script that did not exit 0, also the last ten lines it printed,
   because the first difference of a crash is the top of a stack trace.
8. **Tests.** `scripts/test/historical-normalize.test.ts` is the reference's seven cases.
   `scripts/test/repro-historical.test.ts` runs the command on small made-up source folders (one
   script, one capture, the installed versions as pins): a match, a CRLF capture, one altered
   character, an extra line, a non-zero exit, the order of stdout and stderr, loading a pinned
   package from the copy, writes that must not reach the source folder, five scripts two at a time
   with two of them failing, a `node_modules` folder above the temporary directory, removal of the
   temporary folder, three kinds of version difference with no script started, and the exit 2 cases.
   Both files are part of `npm test`. They read nothing under `experiments/`. Not covered by a test:
   a script ended by a signal or by the time limit, and a script that cannot be started.
9. **The real re-run is a CI step, not a test.** It takes minutes, so it is not part of `npm test`,
   of `npm run repro` (decision 0011, point 2) or of the full tier. The Node job in
   `.github/workflows/ci.yml` runs `npm run repro:historical` on both systems on every push and then
   `npm run verify:preserved` again, which fails if the re-run changed, added or removed a file
   under `experiments/`. That second check also runs when the re-run failed. The job has a limit of
   45 minutes.
10. **The normalisation is the handoff's, unchanged**: CRLF to LF; lines that are only `exit <n>`
    dropped; a number before ` playouts/s` or ` ms` replaced by `<T>`; trailing whitespace and
    trailing blank lines removed. Nothing else is masked. A difference that these rules do not cover
    is a finding to stop on, not a reason for another rule.

## Consequences

- Measured on Windows (Node 22.20.0) on 2026-12-02: all five scripts matched, with 54, 98, 10, 11
  and 33 lines compared, the counts the reference reported on Linux. The run took about 65 seconds at
  a concurrency of two. `npm run verify:preserved` passed afterwards. Linux, and Windows in CI, are
  shown by the CI run of this change.
- The masked values are timings. "state size 60 KB" in `out_b.txt` is not masked and matched.
- The `exit <n>` trailer is dropped whatever its number, as the handoff specifies. A capture that
  ended in `exit 1` would therefore match a fresh run that exits 0. All five captures end in
  `exit 0`.
- `b6_follow.js` is one of the scripts that used oracle information (`docs/EXPERIMENT_LOG.md`). The
  re-run shows that it still prints what it printed, not that its result means what round 2 took it
  to mean.
- The command inherits the caller's environment. A `NODE_PATH` already set is kept after the
  repository's `node_modules`, as in the reference.
- A user who interrupts the command leaves the temporary folder behind.
