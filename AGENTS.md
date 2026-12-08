# BattleLens repository guidance

- Use Node 22 and run `npm ci` at the repository root to install from the lockfile.
- Run `npm run repro` from the root for the standard TypeScript, smoke test, preserved-file and boundary checks. Use [the reproduction guide](docs/REPRODUCING.md) to choose additional checks.
- Keep preserved experiment files intact. Follow [the architecture](docs/ARCHITECTURE.md) and [the information boundaries](docs/INFORMATION_BOUNDARIES.md) when changing package dependencies or behavior.

## Code Review Rules

- Flag any path that exposes hidden opponent information to player-view code, including another side's private request, unrevealed sets, or simulator ground truth. Ground truth is allowed in the test, benchmark, and oracle paths documented in the information boundaries.
- Flag changes that calculate battle mechanics independently of the pinned simulator or damage calculator where the project relies on those adapters as the source of truth.
- Flag changes that hide simulator or arena failures, such as swallowing an error or counting a compromised game as valid. Explain the concrete path and resulting behavior.
