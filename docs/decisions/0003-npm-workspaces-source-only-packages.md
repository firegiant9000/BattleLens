# 0003. npm workspaces with source-only packages

Date: 2026-12-02. Status: accepted.

## Context

The handoff asks for npm workspaces, ES modules and strict TypeScript. It does not say whether packages
are compiled before they are used. Every consumer of a package in Stage 0 is inside this repository:
tests, benchmarks and scripts. Nothing is published.

## Decision

1. Each package is an npm workspace under `packages/<name>` with `"private": true` and
   `"type": "module"`. A package that uses another one lists it in `dependencies` with the exact
   version (`"@battlelens/core": "0.0.0"`), and npm links it from the root `node_modules`.
2. There is no build step and no compiled output. A package's entry point is its TypeScript source:
   `"exports": "./src/index.ts"`. Source is in `src/`, tests are in `test/*.test.ts`, and relative
   imports are written with the `.js` extension that `module: NodeNext` requires.
3. One root `tsconfig.json` type-checks every package, test and script test with `noEmit`. Vitest runs
   the TypeScript directly.
4. Scripts in `scripts/` are plain `.mjs` Node programs, and their tests are in `scripts/test/`. A
   script or benchmark that needs package code is started with `node --import tsx`, using the pinned
   `tsx`, because Node cannot load a package whose entry point is a `.ts` file by itself on every
   22.x release.
5. `core` holds only what several packages share and imports no third-party package. It was created
   in S0-04. Other packages are created by the task that first needs them (decision 0001).

## Consequences

- `npm ci` is the only step between a clone and a test run. There is no stale build output to explain.
- The packages cannot be published or consumed from outside the repository as they are. That is out
  of scope for Stage 0; a build step can be added when something needs it.
- A new workspace package changes `package-lock.json`. The lockfile is committed with the task that
  adds the package, and CI checks that `npm ci` leaves it unchanged.
