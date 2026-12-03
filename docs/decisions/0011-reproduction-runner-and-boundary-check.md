# 0011. The reproduction runner and the boundary check

Date: 2026-12-02. Status: accepted.

## Context

S0-13 asks for `scripts/repro.mjs` (`npm run repro`, `npm run repro:full`), which runs each step as a
child process without a shell, prints a summary table and exits non-zero if any step failed, and for
`scripts/check-boundaries.mjs`, which enforces section 7 of the handoff. The criterion is a test that
gives the runner a deliberately failing step and requires a non-zero exit and a summary naming that
step. Round 2's `run_all.sh` could not fail; that is the defect this task replaces. The handoff does
not say which steps the runner has, how a step is started on Windows, which rules of section 7 a
script can check, or how the script reads source files.

## Decision

1. **Steps are Node programs started directly.** On Windows `npm` is `npm.cmd`, and Node refuses to
   start a `.cmd` file without a shell. So no step calls `npm`: every built-in step is `process.execPath`
   followed by a JavaScript entry point and its arguments, with `shell: false`. The entry points of
   TypeScript and Vitest are read from the `bin` field of their installed `package.json`.
2. **The steps of `npm run repro`** are, in order: the type-check, the tests (smoke tier),
   `verify-preserved` and `check-boundaries`. `npm run repro:full` runs the tests at the full tier
   instead of the smoke tier; the tests are the same, so it does not run both. The runner repeats the
   commands of the npm scripts `typecheck`, `test`, `test:slow`, `verify:preserved` and
   `check:boundaries`; a test compares the two, so a change to one without the other fails.
   - `npm ci` and the lockfile comparison are not steps: they come before the runner, in CI and in
     the instructions of section 8.
   - `repro:historical` (S0-16) and the Python replication (S0-14) are separate commands, as the
     handoff lists them.
3. **Every step runs, whatever happened before it.** The summary then shows the state of the whole
   repository, not only the first failure. A step has failed when it exits non-zero, is ended by a
   signal, or cannot be started. Exit codes of the runner: 0 every step passed; 1 at least one step
   failed; 2 the runner could not run (bad arguments, bad step list), in which case nothing is started.
   An empty step list is 2, not success.
4. **The self-test replaces the step list.** `--steps <file>` gives the runner a JSON list of steps in
   place of the built-in one. `scripts/test/repro.test.ts` uses it for a step that exits 3 between two
   that pass, and requires exit 1, `FAILED (exit 3)` on that step's line, its name in the last line,
   and that the step after it still ran. The test never runs the built-in steps, because they would
   start the test suite from inside itself. `npm run repro:selftest` runs that test file alone; it is
   the "runner self-test" step in CI, and it is also part of `npm test`.
5. **CI runs the listed steps and the runner.** The workflow keeps the steps the handoff lists one by
   one and adds `npm run check:boundaries`, `npm run repro:selftest` and `npm run repro`. The last one
   repeats the type-check and the tests; it is there because the handoff asks CI to show that the
   reproduction command exits zero on both systems.
6. **The boundary check reads tokens, not text.** The script has a small lexer of its own for strings,
   template literals, comments and regular-expression literals, and applies its rules to the tokens.
   A violating line inside a string or a comment is therefore not a finding, which matters because
   the script's own test holds such lines. It uses no parser package: the pinned TypeScript offers its
   syntax tree only under `unstable/`.
7. **What the script checks.** In every `.ts`, `.mts`, `.cts`, `.js`, `.mjs` and `.cjs` file under
   `packages/`, `bench/` and `scripts/`:
   - `pokemon-showdown` is imported only in `packages/sim-adapter`, `@smogon/calc` only in
     `packages/calc-adapter`, `@pkmn/*` only in `packages/tracker`; subpaths and type-only imports count.
   - In a package's files outside its `test/` folder, the `@battlelens/*` packages it may import come
     from a table in the script: `core` none; `formats`, `sim-adapter`, `calc-adapter` and `tracker`
     only `core`; `testkit` `core` and the three adapters. This keeps ground truth out of `tracker` and
     `testkit` out of everything else. A package's tests may import any of them. A package that is not
     in the table is a finding, so a new package cannot pass unnoticed.
   - A relative import does not leave its package, and no relative import leads into `research/` or
     `experiments/`.
   - Nothing under `packages/` imports a Node network module or uses the global `fetch`, `WebSocket`,
     `XMLHttpRequest` or `EventSource`, directly or through `globalThis`, `window` or `self`.
   - An `import()` or `require()` whose argument is not a string literal is a finding, because the
     rules above could not be applied to it.
   - No `catch` clause, and no function given to `.catch()`, has a block that is empty or holds only
     comments or empty statements.
   - A file the lexer cannot read to its end (an open template literal or block comment, brackets
     that do not balance) and a symbolic link are findings. The script never reports success for
     something it did not check.
8. **What the script does not check**, and what does instead:
   - "Snapshots cross package boundaries as strings": the adapter's interface. `snapshot` returns a
     string, `restore` refuses anything else, and the battle handle is opaque (decision 0005).
   - "No wall-clock value appears in any assertion": review. No rule on text separates a time from
     another number reliably.
   - Reads of `experiments/` that are not imports (a path given to `readFileSync`): review. The
     permitted readers are `verify-preserved.mjs`, its test (which copies first), and later
     `repro:historical` and `research/ml`.
   - Network use through a dependency, and submitting a choice to a real battle: nothing in the
     repository has a network client to do it with, and the pinned dependencies are the only ones.
   - A `.catch()` that swallows an error without an empty block (`.catch(() => undefined)`, a named
     function that does nothing, the second argument of `.then`): review.

## Consequences

- A step that needs `npm` itself cannot be a built-in step. None does.
- A new package needs a line in the table of `check-boundaries.mjs` in the same change.
- The lexer decides between a regular expression and a division from the tokens before the slash.
  That is a heuristic. It knows the `)` that closes the condition of `if`, `while`, `for` and `with`,
  and the non-null `!` of TypeScript; a regular expression written directly after a `}` is still read
  as a division. A misreading affects the rest of that line, or ends in the "cannot read to its end"
  finding (which also covers braces, parentheses and brackets that do not balance); the fix belongs in
  the lexer with a test, not in an exception list.
- The script does not guess whether `fetch(`, `import(` or `require(` declares a member or calls the
  global. Only `function name(` and a private `#name(` are taken for declarations. Three versions of a
  guess from the surrounding tokens were written and reviewed, and each let a real call through
  somewhere (a regression each time). So a method or signature that is itself named `fetch`, `import`
  or `require` is reported like a call, and the message says to give it another name. A property that
  holds a function (`fetch: (url: string) => ...`) and a call on an object (`client.fetch(url)`) are
  not affected. A false finding is loud and costs a rename; a missed call would be silent.
- Known limits of a check on tokens: `globalThis['fetch']` and an alias of `fetch` are not seen; JSX
  and escape sequences inside an import specifier are not understood. The repository has none of
  these.
- CI runs the smoke tier twice on every push, once as `npm test` and once inside `npm run repro`.
