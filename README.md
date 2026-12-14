# BattleLens

BattleLens is being built as a multi-format analysis engine for Pokémon Showdown singles battles.
This repository holds **Stage 0**, the tested, reproducible foundation, **Stage 1**, an arena
where scripted agents play paired games under information boundaries, and **Stage 2**, a ladder of
agents that see only a player's view, hold beliefs about the opposing sets and look one turn ahead.
No analysis feature for a user exists yet.

## What it is

- A set of small TypeScript packages around three pinned upstream packages: the official simulator
  (`pokemon-showdown`), the damage calculator (`@smogon/calc`) and the protocol client
  (`@pkmn/client`). Each upstream package is imported by exactly one adapter package.
- Automated tests that cross-check those packages against each other: team legality, legal actions,
  copying a battle, simulator damage against calculator damage, and a player's view of a battle
  against the simulator's state.
- Three rounds of earlier experiments, preserved unchanged under `experiments/`, with a hash
  manifest, a log of what each one found and what was wrong with it, and a command that re-runs five
  of them and compares the output with what was captured at the time.
- An arena (Stage 1): player and oracle agent interfaces, a game record that replays, compromised
  games that are counted and never hidden, paired matches with pair statistics, and a baseline suite
  that plays three scripted agents against each other.
- A ladder (Stage 2): a tracked view, a player's view, beliefs from the simulator's own team generator,
  a battle rebuilt from a described position, a one-turn payoff table, four agents (`max-damage`,
  `belief-max-damage`, `look-ahead` and the oracle `oracle-look-ahead`), a ladder suite that measures each
  rung against the one below, and a command that shows what an agent believed at one decision.
- A throughput benchmark, a research sandbox with one replicated result, and an empty model
  registry.

Its rules: every mechanical number comes from the simulator or the calculator; analysis code sees
only what a player can see; nothing fails silently.

## What it is not

- Not a battle bot. Nothing here chooses moves, beyond the arena's agents (`random`, `moves-first`,
  `max-damage`, `belief-max-damage`, `look-ahead` and the oracles `oracle-max-damage` and
  `oracle-look-ahead`) and the drivers that tests need. BattleLens submits no choice to a real battle,
  and nothing can.
- Not connected to anything. No code under `packages/` opens a network connection. Nothing talks to
  Pokémon Showdown's servers or its replay API, and nothing downloads replays, teams, datasets or
  model weights.
- Not an analysis tool yet. There is no report, browser extension or user interface, and the
  look-ahead is one turn. Those belong to later stages (`docs/ARCHITECTURE.md`). The command-line
  programs are the benchmark suites, the set table and belief programs, and the inspect command.
- Not a trained model. The research sandbox repeats one round-2 result (two small logistic models)
  and stops there.

## Current stage

Stage 2 is complete: it built the ladder and measured it (`docs/ARCHITECTURE.md`, section 7). Reporting
run 1 is recorded in decision 0046: every rung beats the rung below, and the hard floor is met. A Stage 3
specification comes next. Stage 1 built the arena and a baseline suite (`docs/ARCHITECTURE.md`, section 6).
What is supported, per format, is in `docs/FORMAT_SUPPORT.md`, which is generated from the format
registry. Stage 1 added the format `gen7randombattle` there, at level 0 ("recognized"). The levels
Stage 0 set:

- Gen 9 Random Battle is at level 1, "mechanically validated".
- Gen 9 OU and National Dex AG are at level 0 with the note "mechanical checks pass on one team
  source": the five mechanical tests pass on one pair of handwritten fixture teams per format. Level 1
  needs at least six teams from at least two independent sources, and calculator coverage, which is
  not run for these formats.
- Levels 2 to 4 have no criteria yet. No format is "analytically" or "strategically" supported.

## Quick start

You need Git and Node 22 (`.nvmrc`; developed on 22.20 and 22.23). After the clone, `npm ci` is the
only step that uses the network.

The commands below are verified in CI on `windows-latest` and `ubuntu-latest` with Node 22.
`docs/REPRODUCING.md` has the state of each command and the CI runs behind it.

Windows (PowerShell), with nvm-windows (another version manager works too, as long as
`node --version` prints v22):

```powershell
nvm install 22; nvm use 22        # confirm with: node --version
git clone -c core.autocrlf=false https://github.com/firegiant9000/BattleLens.git battlelens
cd battlelens
npm ci
npm run repro
npm run repro:historical
```

Linux, with any Node version manager (macOS should work the same way and is untested):

```sh
nvm install 22 && nvm use 22
git clone -c core.autocrlf=false https://github.com/firegiant9000/BattleLens.git battlelens
cd battlelens
npm ci
npm run repro
npm run repro:historical
```

`npm run repro` type-checks, runs the tests at their small sizes, verifies the preserved experiments
and checks the import boundaries, then prints a summary table. It takes about two minutes.
`npm run repro:historical` re-runs five round-2 scripts and takes one to two minutes. Both exit
non-zero when anything fails.

The clone option applies to this repository only and keeps Git from converting line endings on
checkout. Never set it with `--global` or `--system`. In an existing clone use
`git config --local core.autocrlf false`.

Which command proves what, and on which operating systems each has been verified, is in
`docs/REPRODUCING.md`. macOS is untested. Python is needed only for the research sandbox and is
supported on Linux only.

## Where things are

| Path | What it holds |
| --- | --- |
| `packages/` | `core`, `formats`, `sim-adapter`, `calc-adapter`, `tracker`, `testkit`; from Stage 1 `agents`, `arena`, `oracle-agents`; from Stage 2 `player-view`, `reasoning-agents`, `beliefs`, `payoff` |
| `fixtures/` | Fixture teams and golden files used by the tests, and the committed set table (`fixtures/sets/`) |
| `bench/` | The throughput benchmark, the baseline suite (`npm run bench:baseline`), the ladder suite (`npm run bench:ladder`), the set table program (`npm run bench:sets`), the belief measurement (`npm run bench:beliefs`), the look-ahead failure measurement (`npm run bench:look-ahead-failures`), the inspect command (`npm run inspect`) and their tests |
| `scripts/` | The reproduction runner, the preserved-file check, the boundary check, the historical re-run |
| `experiments/` | The three preserved rounds of experiments. Read-only |
| `research/` | The research sandbox. Isolated from the packages. Linux only |
| `models/registry.json` | The model registry. It is empty |
| `docs/` | The documents below |

## Documents

- `docs/ARCHITECTURE.md`: the packages, the import rules, the two tracks, what Stage 1 and Stage 2 built.
- `docs/INFORMATION_BOUNDARIES.md`: what a spectator, a player and the simulator each know, and
  where ground truth may be used.
- `docs/REPRODUCING.md`: every command, what it runs and what it proves.
- `docs/FORMAT_SUPPORT.md`: support levels and the current level of each format.
- `docs/EXPERIMENT_LOG.md`: each preserved experiment, its result and its known defects.
- `docs/decisions/`: one short record per design decision.
- `docs/upstream/`: drafts of two reports for upstream packages. They have not been filed.

## License

MIT; see `LICENSE` (decision 0026). The packages BattleLens depends on at run time
(`pokemon-showdown`, `@smogon/calc` and the `@pkmn` packages) are MIT-licensed as well.
