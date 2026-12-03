# Stage 1 Arena Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Stage 1 arena: agents play Pokémon Showdown singles battles from a player's view, every game is one replayable record, every failure compromises and stops the game, and paired matches are scored per pair.

**Architecture:** Three new packages. `agents` (player-view agents) may import `core` only, so the boundary check keeps it away from the simulator. `arena` (game loop, record, replay, matches, statistics) imports `core`, `formats` and `sim-adapter` and is handed agents as arguments. `oracle-agents` holds the one agent that is given ground truth. A baseline suite under `bench/` writes results.

**Tech Stack:** TypeScript 7.0.2 (strict, NodeNext, source-only packages), Node 22, npm workspaces, Vitest 5.1.2, fast-check, `pokemon-showdown` 0.11.11 through `sim-adapter`, `@smogon/calc` through `calc-adapter`.

**Spec:** `docs/STAGE1_SPEC.md`. Read it before any task. Section numbers below ("spec 6.6") refer to it.

## Global Constraints

- `experiments/` is read-only; nothing in it is ported or imitated. `npm run verify:preserved` must keep passing (88 files).
- Stage 0 packages change only as spec 6.2 says. Where a pinned count in an existing test changes, the decision record of that wave says which and why.
- Every mechanical number comes from the simulator or the calculator. Nothing fails silently: no empty `catch`, no substituted choice, no default in place of an error.
- No wall-clock value in a record or an assertion.
- No package's `src/` imports `testkit`. Tests, `bench/` and `scripts/` may.
- A new package needs, in the same commit: `packages/<name>/package.json` (shape of `packages/tracker/package.json`: `"type": "module"`, `"exports": "./src/index.ts"`, exact `"0.0.0"` workspace dependencies), `src/index.ts`, a row in `ALLOWED_PACKAGE_IMPORTS` (`scripts/check-boundaries.mjs:46-53`), and `package-lock.json` updated by plain `npm install` run from the repository root. Never `npm install --prefix`.
- Imports use `.js` extensions and named re-exports, as in `packages/tracker/src/index.ts`.
- A test that takes more than about two seconds locally gets an explicit `{ timeout }`. Sample sizes come from `tierSize({ smoke, full })` in `@battlelens/testkit`.
- Public repository: no private detail, no license file, no invented or downloaded team, no Claude attribution in commits or pull requests.
- Decision records continue from `docs/decisions/0017-*.md`; take the next free number when you write one.

## How to run things

- If `node -e "console.log(process.cwd())"` shows a lowercase drive letter, Vitest fails every suite. Run scripts as `npm --prefix "C:/dev/BattleLens" run <script>` and one test file as `npm --prefix "C:/dev/BattleLens" test -- <path/to/file.test.ts>`.
- Gate for a task: `npm run typecheck` and the task's test file. Gate for a wave: `npm run repro` (`repro: OK, 4 steps passed`).
- Send full test output to a file in the session scratchpad and read only the summary and the failures.

## Waves, branches and close-out

One wave per session, one branch and one pull request per wave, branched from `main` after the previous wave's pull request is merged (if it is not merged, ask the owner whether to wait or stack).

| Wave | Branch | Tasks |
| --- | --- | --- |
| 0 | `stage1/spec` (exists) | S1-01 |
| 1 | `stage1/gen7-ultra` | S1-02 to S1-05 |
| 2 | `stage1/choose` | S1-06 to S1-08 |
| 3 | `stage1/agents-loop` | S1-09 to S1-12 |
| 4 | `stage1/failures` | S1-13 to S1-16 |
| 5 | `stage1/replay` | S1-17, S1-18 |
| 6 | `stage1/oracle` | S1-19 to S1-22 |
| 7 | `stage1/pairs` | S1-23, S1-24 |
| 8 | `stage1/baseline` | S1-25, S1-26 |

**Commits.** Commit after each task on the wave's branch, with a message that starts with the task id (`S1-07: ...`), written as the owner. Approval of this plan is the instruction to make those commits. Push and open the pull request only when the owner says so; the owner merges.

**Close-out of every wave** (part of its last task):

- [ ] Bring the documents up to date for what the wave built: `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md`, `docs/REPRODUCING.md` (its test-file and test counts are measured, not guessed), and one decision record for the choices the wave made.
- [ ] `npm run repro` passes locally.
- [ ] After the owner's go-ahead to push: CI is green on Windows and Linux, and the full tier is green on both (`gh workflow run nightly.yml --ref <branch>`). The pull request body names both runs; a document cannot name a run of its own commit.

**Implementer briefs.** One task per agent, on the model the task is tagged with. Brief it to Grep first and Read only line ranges. End every brief with: "Hard stop at 80 tool calls: commit what is done, report what remains." Review each task with one reviewer scoped to the task diff; at most two fix rounds, then bring it to the owner.

## Review Focus

Failure modes the spec implies and that are easy to miss. Each has a test in the task named.

1. **An agent answers with something that is not JSON data** (`undefined`, a function, `NaN`, a cyclic object). Expected: the game is compromised as `agent-unlisted-action`; the arena does not crash. Test in S1-14.
2. **A record is written to a file and replayed later.** A key that held `undefined` is gone after `JSON.stringify`. Expected: a record equals its own JSON round trip, and the round-tripped record replays. Tests in S1-12 and S1-17.
3. **Both sides are refused at the same decision point.** `step` could not continue here (`cantUndo`). Expected: `p1` is asked again until accepted, then `p2`, and the game goes on. Test in S1-13.
4. **Only one side has to act** (a forced switch in the middle of a turn). Expected: only that side is asked, and the game ends normally. Test in S1-12.
5. **Records of two matches are mixed, or a pair is half there.** Expected: `pairStatistics` throws; it does not compute a number from malformed pairs. Test in S1-24.

---

## Wave 0: `stage1/spec`

### Task S1-01: Commit the specification and close the Stage 0 leftovers

**model: sonnet**

**Files:**
- Commit: `docs/STAGE1_SPEC.md`, `docs/STAGE1_PLAN.md`
- Modify: `.github/workflows/nightly.yml` (the header comment and the last step), `docs/REPRODUCING.md` (rows for `npm run test:slow` and `npm run repro:full`, and the list of CI runs)
- Create: `docs/decisions/0017-stage-1-specification-and-stage-0-leftovers.md`

- [ ] **Step 1:** Run `npm run repro:full` on Windows, output to a scratchpad file. Expected last lines: `repro: OK, 4 steps passed`, exit code 0. If it fails, stop and report the failing step.
- [ ] **Step 2:** In `nightly.yml`, replace the last step with the one command, so that the workflow verifies `repro:full` on both systems every night:

```yaml
      - name: Reproduction runner at the full tier
        run: npm run repro:full
```

  Update the file's header comment to say it runs `npm run repro:full`, which contains the full tier.
- [ ] **Step 3:** Check whether the schedule has fired from `main`: `gh run list --workflow nightly.yml --event schedule --limit 3`. Record what it shows.
- [ ] **Step 4:** Ask the owner: "Decision 0015 records the five mechanical criteria as met for `gen9ou` and `gen9nationaldexag` on two fixture teams each, both staying at level 0. Confirm, or correct?" Record the answer. With no answer, record "not yet confirmed by the owner" and go on.
- [ ] **Step 5:** Write decision 0017: the spec was approved on 2026-12-03; the result of step 1; the workflow change; the schedule state; the owner's answer. Update the two rows and the run list in `docs/REPRODUCING.md` (Windows: verified locally at this commit; Linux: "verified by the Nightly run named in the pull request").
- [ ] **Step 6:** `npm run repro` passes. Commit. After the owner's go-ahead, push; the change to `nightly.yml` starts the Nightly workflow by itself. Both systems must be green.

---

## Wave 1: `stage1/gen7-ultra`

### Task S1-02: Ultra Burst in `core` and `sim-adapter`

**model: sonnet**

**Files:**
- Modify: `packages/core/src/types.ts:46-47`, `packages/sim-adapter/src/actions.ts:34-37,59,85-86`, `packages/sim-adapter/src/battle.ts:118-128`
- Test: `packages/core/test/types.test.ts`, `packages/sim-adapter/test/adapter.test.ts:191-196`

**Interfaces:**
- Produces: `MoveModifier = 'mega' | 'zmove' | 'ultra' | 'terastallize'`; `actionToChoice` writes `move N ultra`; `legalActions` lists each usable move as plain, `mega`, `ultra`, `terastallize` (in that order), then Z-Moves, then switches.

- [ ] **Step 1: Failing tests.** In `types.test.ts`:

```ts
it('writes an Ultra Burst', () => {
  expect(actionToChoice({ kind: 'move', slot: 2, modifier: 'ultra' })).toBe('move 2 ultra');
});
```

  In `adapter.test.ts`, replace the test at 191-196 (it pinned the throw for `canUltraBurst`) with:

```ts
it('lists Ultra Burst, and the simulator takes it once', () => {
  const necrozma = set('Necrozma-Dusk-Mane @ Ultranecrozium Z', ['Ability: Prism Armor'], ['Photon Geyser']);
  const battle = started(team(necrozma), team(BLISSEY));
  expect(legalActions(battle, 'p1', 'omniscient').map(actionToChoice)).toContain('move 1 ultra');
  step(battle, { p1: { kind: 'move', slot: 1, modifier: 'ultra' }, p2: MOVE_1 });
  expect(logOf(battle).some((line) => line.startsWith('|-burst|'))).toBe(true);
  expect(legalActions(battle, 'p1', 'omniscient').map(actionToChoice)).not.toContain('move 1 ultra');
});

it('refuses an Ultra Burst from a Pokémon that cannot do it', () => {
  const battle = started(team(PIKACHU), team(BLISSEY));
  expect(() => step(battle, { p1: { kind: 'move', slot: 1, modifier: 'ultra' }, p2: MOVE_1 })).toThrow(IllegalChoiceError);
});

it('still reports Dynamax as a gimmick it cannot express', () => {
  const battle = create({ format: toFormatId('gen8randombattle'), seed: toSeed([1, 2, 3, 4]), teams: { p1: team(PIKACHU), p2: team(BLISSEY) } });
  expect(() => legalActions(battle, 'p1', 'omniscient')).toThrow(/canDynamax/);
});
```

  Use the file's own `set`, `team`, `started`, `PIKACHU`, `BLISSEY`, `MOVE_1` helpers. Random Battle has no team preview and, in Generation 8, no Dynamax Clause; if the pinned simulator's request offers no Dynamax there, use another Generation 8 format that does and say so in the decision record.
- [ ] **Step 2:** Run both files; the new tests fail (type error on `'ultra'`, and the throw for `canUltraBurst`).
- [ ] **Step 3:** Add `'ultra'` to `MoveModifier` and its doc comment. In `legalActions`, remove `canUltraBurst` from the throwing list and push the `ultra` variant after `mega` when `active.canUltraBurst` is set. In `droppedModifier`, an `ultra` is kept when the recorded action's `mega` field is set: the pinned simulator records an Ultra Burst there (`dist/sim/side.js:581`, `mega: mega || ultra`).
- [ ] **Step 4:** `npm run typecheck`, then both test files and `packages/testkit/test/legal-actions.test.ts` pass (that file is not edited yet and must be unchanged by this task).
- [ ] **Step 5:** Commit.

### Task S1-03: Register `gen7randombattle`

**model: haiku**

**Files:**
- Modify: `packages/formats/src/registry.ts` (the `FORMATS` array), `docs/FORMAT_SUPPORT.md` (generated)
- Test: `packages/formats/test/registry.test.ts:48` ("registers the seven Stage 0 formats")

- [ ] **Step 1: Failing test.** Change the test at line 48 to expect eight ids, with `gen7randombattle` directly after `gen9randombattle`, and rename it "registers the Stage 0 formats and gen7randombattle". Add:

```ts
it('gen7randombattle is a generated-team format at level 0', () => {
  const entry = getFormat('gen7randombattle');
  expect(entry).toMatchObject({ teams: 'generated', level: 0, stage0Target: 0 });
  expect(entry.note).toBe('added in Stage 1 for the arena; not checked against the calculator or the tracker');
});
```

- [ ] **Step 2:** Run the file; both fail.
- [ ] **Step 3:** Add the entry after `gen9randombattle`: `{ id: toFormatId('gen7randombattle'), teams: 'generated', level: 0, stage0Target: 0, note: '<the note above>', level1: NOTHING_MET }`.
- [ ] **Step 4:** `npm run docs:formats`, then `packages/formats/test/` passes (the document test compares the committed file with the registry).
- [ ] **Step 5:** Commit.

### Task S1-04: The legal-action rejection test in Generation 7, with `ultra` candidates

**model: sonnet**

**Files:**
- Test: `packages/testkit/test/legal-actions.test.ts:22-24,30,191-228`, plus one named test at the end

- [ ] **Step 1:** Add `const GEN7_RANDOM = toFormatId('gen7randombattle');`. Add `'ultra'` to `MODIFIERS` (line 30), which makes `UNIVERSE` 26 candidates. Add the case `[GEN7_RANDOM, tierSize({ smoke: 4, full: 20 })]` with generated teams to the main `describe` (194-228); make `randomTeams` take the format if it does not.
- [ ] **Step 2:** Add the named test:

```ts
it('Ultra Burst in gen7randombattle: listed, accepted, and nothing else changes', () => {
  const necrozma = team(set('Necrozma-Dusk-Mane @ Ultranecrozium Z', ['Ability: Prism Armor'], ['Photon Geyser', 'Earthquake']));
  const battle = create({ format: GEN7_RANDOM, seed: toSeed([1, 2, 3, 4]), teams: { p1: necrozma, p2: team(BLISSEY) } });
  expect(choices(battle, 'p1')).toContain('move 1 ultra');
  expect(examineAll(battle).failures).toEqual([]);
});
```

- [ ] **Step 3:** Run the file. The Generation 9 cases must still pass. Update `GAME_0` (line 191) only if its counts changed because the universe grew, and note old and new values for the decision record.
- [ ] **Step 4:** If the Generation 7 walk finds a listed action refused or an unlisted one accepted, that is a finding about the adapter, not something to exclude. Fix it in `actions.ts` or `battle.ts` if the cause is clear and small; otherwise stop and bring it to the owner with the failing choice and position.
- [ ] **Step 5:** Run the file in the full tier (`npm run test:slow -- packages/testkit/test/legal-actions.test.ts`), read per-test times with `--reporter=verbose`, set timeouts. Commit.

### Task S1-05: Clone fidelity in Generation 7, and the wave's close-out

**model: sonnet**

**Files:**
- Test: `packages/testkit/test/experiment-b.test.ts:26-28,230-232`
- Modify (after CI): `packages/formats/src/registry.ts`, `docs/FORMAT_SUPPORT.md`
- Create: `docs/decisions/0018-ultra-burst-and-gen7randombattle.md`

- [ ] **Step 1:** Add `[GEN7_RANDOM, tierSize({ smoke: 10, full: 30 }), randomTeams]` to the B2 cases (230-232), with generated Generation 7 teams. The golden file and B3 are not touched.
- [ ] **Step 2:** Run the file in both tiers; zero divergences. A divergence is a finding: stop and report.
- [ ] **Step 3:** Wave close-out (see above). Decision 0018 records: the `ultra` modifier and where the simulator records it; that Dynamax and the X/Y Mega choices still throw; the changed pinned counts from S1-04; the Generation 7 sample sizes.
- [ ] **Step 4:** After the full tier is green in CI on both systems, add `const GEN7_MET = { ...NOTHING_MET, 'legal-actions': true, 'clone-fidelity': true }` with a comment naming the run and commit, use it for `gen7randombattle`, regenerate `docs/FORMAT_SUPPORT.md`, and commit.

---

## Wave 2: `stage1/choose`

### Task S1-06: `choose`, one side at a time

**model: sonnet**

**Files:**
- Modify: `packages/sim-adapter/src/battle.ts:68-116`, `packages/sim-adapter/src/index.ts:2`
- Test: `packages/sim-adapter/test/choose.test.ts` (new)

**Interfaces:**
- Produces: `choose(battle: SimBattle, side: SideId, action: Action): void`, exported from `@battlelens/sim-adapter`. Throws `SimulatorError` when the battle has ended, the side has no pending request, or the side's choice is already recorded; `IllegalChoiceError` when the simulator refuses the choice or drops its modifier. Runs the turn when every side that has to act has chosen. `step` is unchanged in interface and behaviour.

- [ ] **Step 1: Failing tests.** Copy the builders `set`, `team`, `started` (National Dex AG, team preview passed) and the sets `PIKACHU`, `BLISSEY` from `packages/testkit/test/legal-actions.test.ts:253-271`. Tests:

```ts
it('runs the turn only when both sides have chosen', () => {
  const battle = started(team(PIKACHU), team(BLISSEY));
  const before = logOf(battle).length;
  choose(battle, 'p1', MOVE_1);
  expect(statusOf(battle).turn).toBe(1);
  expect(logOf(battle).length).toBe(before);
  choose(battle, 'p2', MOVE_1);
  expect(statusOf(battle).turn).toBe(2);
});

it('a second choice from a side that has chosen is a SimulatorError', () => {
  const battle = started(team(PIKACHU), team(BLISSEY));
  choose(battle, 'p1', MOVE_1);
  expect(() => choose(battle, 'p1', MOVE_2)).toThrow(SimulatorError);
  choose(battle, 'p2', MOVE_1);
  expect(logOf(battle).join('\n')).toContain('|move|p1a: Pikachu|Thunderbolt');
});

it('Arena Trap: the refusal updates the request, the other choice stands, a new choice runs the turn', () => {
  const battle = started(team(PIKACHU, BLISSEY), team(set('Dugtrio', ['Ability: Arena Trap'], ['Earthquake'])));
  expect(legalActions(battle, 'p1', 'player')).toContainEqual({ kind: 'switch', slot: 2, possiblyIllegal: true });
  choose(battle, 'p2', MOVE_1);
  expect(() => choose(battle, 'p1', { kind: 'switch', slot: 2 })).toThrow(/trapped/);
  const active = JSON.parse(requestOf(battle, 'p1') as string).active[0];
  expect(active.trapped).toBe(true);
  expect(active.maybeTrapped).toBeUndefined();
  expect(legalActions(battle, 'p1', 'player').some((a) => a.kind === 'switch')).toBe(false);
  choose(battle, 'p1', MOVE_1);
  expect(statusOf(battle).turn).toBe(2);
});

it('Imprison: the refused move is marked disabled in the request', () => {
  const battle = started(team(set('Mew', ['Ability: Synchronize'], ['Imprison', 'Seismic Toss'])), team(BLISSEY));
  step(battle, { p1: MOVE_1, p2: MOVE_2 });
  expect(() => choose(battle, 'p2', MOVE_1)).toThrow(/disabled/);
  expect(JSON.parse(requestOf(battle, 'p2') as string).active[0].moves[0].disabled).toBe(true);
  expect(legalActions(battle, 'p2', 'player').map(actionToChoice)).not.toContain('move 1');
});
```

  Also: a choice for a waiting side and a choice after the battle has ended are `SimulatorError`; a dropped modifier is an `IllegalChoiceError` matching `/dropped "terastallize"/` (the Dragonite and Outrage position of `legal-actions.test.ts:363-379`); and for three seeded `gen9randombattle` games, playing with `choose` (`p1` then `p2`) gives the same `logOf` as playing the same actions with `step`.
- [ ] **Step 2:** Run the file; it fails (no `choose`).
- [ ] **Step 3:** Move the body of `step`'s per-side loop (96-114) into a private `submit(sim, side, action)`. `choose` checks its three `SimulatorError` conditions (`simSide.isChoiceDone()` for "already chosen"), then calls `submit`. `step` keeps its own checks and calls `submit` for each side.
- [ ] **Step 4:** The new file, `adapter.test.ts` and the whole `packages/testkit/test/` folder pass unchanged.
- [ ] **Step 5:** Commit.

### Task S1-07: `LegalAction` and `mulberry32` move to `core`

**model: sonnet**

**Files:**
- Create: `packages/core/src/random.ts`
- Modify: `packages/core/src/types.ts`, `packages/core/src/index.ts`, `packages/sim-adapter/src/actions.ts:7-12`, `packages/sim-adapter/src/index.ts:5`, `packages/testkit/src/random.ts:21-31`, `packages/testkit/src/index.ts:1`
- Test: `packages/core/test/random.test.ts` (new)

**Interfaces:**
- Produces: from `@battlelens/core`: `type LegalAction = Action & { readonly possiblyIllegal?: true }` and `mulberry32(seed: number): () => number`. `@battlelens/sim-adapter` still exports `LegalAction`, and `@battlelens/testkit` still exports `mulberry32`, both as re-exports from `core`.

- [ ] **Step 1: Failing test.** `random.test.ts` holds the same pinned assertions as `packages/testkit/test/helpers.test.ts:34-38`, importing `mulberry32` from `../src/index.js`.
- [ ] **Step 2:** Run it; it fails.
- [ ] **Step 3:** Move the function body and its doc comment unchanged into `core/src/random.ts`; move the `LegalAction` type and doc comment into `core/src/types.ts`; export both from `core/src/index.ts`. `sim-adapter/src/actions.ts` imports the type from `core`; `sim-adapter/src/index.ts` re-exports it with `export type { LegalAction } from '@battlelens/core';`. `testkit/src/random.ts` imports `mulberry32` from `core` where it needs it, and `testkit/src/index.ts` re-exports it from `core`.
- [ ] **Step 4:** `npm run typecheck` and `npm test` pass with no other file changed.
- [ ] **Step 5:** Commit.

### Task S1-08: The player-agent types in `core`, and the wave's close-out

**model: haiku**

**Files:**
- Create: `packages/core/src/agent.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/agent.test.ts` (new)
- Create: `docs/decisions/0019-a-per-side-choose-and-agent-types-in-core.md`

**Interfaces:**
- Produces, exported as types from `@battlelens/core`, exactly as in spec 6.3: `AgentInfo`, `GameStart`, `PlayerObservation`, `PlayerAgent`, and

```ts
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };
```

- [ ] **Step 1: Test** (it fails to compile until the types exist):

```ts
it('a player agent is plain data in and an action out', () => {
  const agent: PlayerAgent = {
    kind: 'player',
    info: { id: 'first', version: '1', settings: {}, datasets: [] },
    start: () => (observation) => observation.legalActions[0] as Action,
  };
  const decide = agent.start({ format: toFormatId('gen9randombattle'), side: 'p1', seed: 1 });
  const observation: PlayerObservation = {
    format: toFormatId('gen9randombattle'), side: 'p1', request: '{}',
    legalActions: [{ kind: 'default' }], newLines: [], refused: null,
  };
  expect(decide(observation)).toEqual({ kind: 'default' });
});
```

- [ ] **Step 2:** Write `agent.ts` with the interfaces of spec 6.3, each field with the doc comment the spec gives it. Export from `index.ts`.
- [ ] **Step 3:** `npm run typecheck` and the test pass.
- [ ] **Step 4:** Wave close-out. Decision 0019 records why `choose` exists (`cantUndo`, `dist/sim/side.js:589,739,889`), that `step` is unchanged, and the two moves into `core`. Commit.

---

## Wave 3: `stage1/agents-loop`

### Task S1-09: Package `agents` with `random`

**model: sonnet**

**Files:**
- Create: `packages/agents/package.json`, `packages/agents/src/index.ts`, `packages/agents/src/random.ts`
- Modify: `scripts/check-boundaries.mjs:46-53`, `scripts/test/check-boundaries.test.ts:117-128`, `package-lock.json` (by `npm install`)
- Test: `packages/agents/test/random.test.ts`

**Interfaces:**
- Consumes: `PlayerAgent`, `mulberry32` from `@battlelens/core`.
- Produces: `export const random: PlayerAgent` with `info = { id: 'random', version: '1', settings: {}, datasets: [] }`. It draws one number per decision and returns `legalActions[Math.floor(draw * legalActions.length)]`; with an empty list it throws an `Error`.

- [ ] **Step 1: Failing tests.** In `check-boundaries.test.ts`, add `'agents'` to the list at line 125 and:

```ts
it('flags agents src importing anything but core', () => {
  for (const name of ['sim-adapter', 'calc-adapter', 'tracker', 'formats', 'arena', 'oracle-agents']) {
    expectFlag({ 'packages/agents/src/x.ts': `import { a } from '@battlelens/${name}';\n` }, 'PACKAGE-IMPORT', 'packages/agents/src/x.ts:1');
  }
});
```

  In `random.test.ts` (with `observation(list)` building a `PlayerObservation` around a list of actions):

```ts
it('draws as mulberry32 does, from its game seed', () => {
  const list: Action[] = [{ kind: 'move', slot: 1 }, { kind: 'move', slot: 2 }, { kind: 'switch', slot: 2 }];
  const decide = random.start({ format: FORMAT, side: 'p1', seed: 7 });
  const draw = mulberry32(7);
  for (let i = 0; i < 50; i++) expect(decide(observation(list))).toEqual(list[Math.floor(draw() * list.length)]);
});
it('two games with the same seed decide alike, and every action is reached', () => { /* 200 decisions; both sequences equal; all 3 actions seen */ });
it('throws when it is offered nothing', () => { expect(() => random.start(START)(observation([]))).toThrow(); });
```

- [ ] **Step 2:** Run both; they fail.
- [ ] **Step 3:** Create the package (dependency: `@battlelens/core` only), add the row `agents: ['core']`, run `npm install` from the repository root, and write `random.ts`.
- [ ] **Step 4:** Both test files, `npm run check:boundaries` and `npm run typecheck` pass. `git diff package-lock.json` shows only the two entries for `packages/agents`.
- [ ] **Step 5:** Commit.

### Task S1-10: `moves-first`

**model: haiku**

**Files:**
- Create: `packages/agents/src/moves-first.ts`
- Modify: `packages/agents/src/index.ts`
- Test: `packages/agents/test/moves-first.test.ts`

**Interfaces:**
- Produces: `export const movesFirst: PlayerAgent`, `info = { id: 'moves-first', version: '1', settings: {}, datasets: [] }`. One `mulberry32` draw per decision, uniform within the first non-empty group of spec 6.7: listed moves with a modifier; listed plain moves; everything listed.

- [ ] **Step 1: Failing tests** (100 decisions each, seed 3):

```ts
it('takes a gimmick as soon as one is offered', () => {
  // [move 1, move 1 terastallize, move 2, switch 2] -> always { kind: 'move', slot: 1, modifier: 'terastallize' }
});
it('never switches while it has a move', () => {
  // [move 1, move 2, switch 2] -> only moves, and both moves are seen
});
it('switches when it has no move', () => { /* [switch 2, switch 3] -> both seen */ });
it('takes default at team preview', () => { /* [default] -> default */ });
it('treats a move flagged possiblyIllegal as a move', () => {
  // [{ move 1, possiblyIllegal: true }, switch 2] -> always the move
});
```

- [ ] **Step 2 to 4:** Fail, implement, pass, `npm run typecheck`.
- [ ] **Step 5:** Commit.

### Task S1-11: Package `arena`: the record and the observation

**model: sonnet**

**Files:**
- Create: `packages/arena/package.json` (dependencies `@battlelens/core`, `@battlelens/formats`, `@battlelens/sim-adapter`), `packages/arena/src/index.ts`, `packages/arena/src/record.ts`, `packages/arena/src/observe.ts`
- Modify: `scripts/check-boundaries.mjs` (row `arena: ['core', 'formats', 'sim-adapter']`), `scripts/test/check-boundaries.test.ts:125` (add `'arena'`), `package-lock.json`
- Test: `packages/arena/test/record.test.ts`, `packages/arena/test/observe.test.ts`

**Interfaces:**
- Produces, in `record.ts`:

```ts
export type GameLabel = 'player' | 'oracle';
export type CompromiseReason =
  | 'agent-unlisted-action' | 'choice-refused' | 'calculator-error'
  | 'agent-error' | 'simulator-error' | 'stream-rewritten';
export type TeamSource = { readonly kind: 'generated'; readonly seed: Seed } | { readonly kind: 'fixture'; readonly id: string };
export interface RecordTeam { readonly packed: string; readonly source: TeamSource }
export interface RecordAgent {
  readonly kind: 'player' | 'oracle'; readonly id: string; readonly version: string;
  readonly settings: JsonObject; readonly datasets: readonly string[]; readonly seed: number;
}
export type GameEvent =
  | { readonly side: SideId; readonly choice: string; readonly outcome: 'accepted' }
  | { readonly side: SideId; readonly choice: string; readonly outcome: 'refused'; readonly reason: string }
  | { readonly side: SideId; readonly choice: string; readonly outcome: 'failed'; readonly message: string };
export interface Compromise {
  readonly reason: CompromiseReason; readonly side: SideId | null;
  readonly message: string;
  /** An AdapterError's `reason`; for an unlisted action, the JSON text of what the agent returned; else null. */
  readonly detail: string | null;
}
export interface Provenance {
  readonly commit: string; readonly dirty: boolean; readonly node: string;
  readonly os: { readonly platform: string; readonly release: string; readonly arch: string };
  readonly packages: Readonly<Record<string, string>>;
}
export interface GameRecord {
  readonly schema: 1; readonly label: GameLabel; readonly format: FormatId; readonly seed: Seed;
  readonly teams: Readonly<Record<SideId, RecordTeam>>;
  readonly agents: Readonly<Record<SideId, RecordAgent>>;
  readonly pair: { readonly index: number; readonly game: 0 | 1 } | null;
  readonly events: readonly GameEvent[];
  readonly result: { readonly ended: boolean; readonly winner: SideId | 'tie' | null; readonly turns: number };
  readonly logHash: string;
  readonly compromised: Compromise | null;
  readonly provenance: Provenance;
}
export function provenanceOf(manifest: ResultManifest): Provenance;   // git, node, os, packages; nothing else
export function logHashOf(log: readonly string[]): string;            // SHA-256 hex of the lines that do not start with '|t:|', joined by '\n'
export function choiceToAction(choice: string): Action;               // inverse of actionToChoice; throws TypeError on anything else
export function sameAction(a: Action, b: Action): boolean;            // kind, slot and modifier
```

- Produces, in `observe.ts`:

```ts
export interface SideStream { readonly handed: string[] }             // the lines already handed to this side's agent
export class StreamRewrittenError extends Error {}
export function jsonCopy<T>(value: T): T;                              // JSON.parse(JSON.stringify(value))
export function playerObservation(
  battle: SimBattle, format: FormatId, side: SideId, stream: SideStream, refused: PlayerObservation['refused'],
): PlayerObservation;
```

  `playerObservation` reads `playerLogOf`; throws `StreamRewrittenError` unless `stream.handed` is a prefix of it; appends the lines after the prefix to `stream.handed` and returns them as `newLines`; takes `request` from `requestOf` and `legalActions` from `legalActions(battle, side, 'player')`; returns a `jsonCopy`.

- [ ] **Step 1: Failing tests.** `record.test.ts`:

```ts
it('hashes the log without its |t:| lines', () => {
  expect(logHashOf(['a', '|t:|1700000000', 'b'])).toBe(createHash('sha256').update('a\nb').digest('hex'));
});
it('choiceToAction undoes actionToChoice for every action', () => {
  // default, moves 1-4 x (plain, mega, zmove, ultra, terastallize), switches 1-6
  for (const action of ALL) expect(choiceToAction(actionToChoice(action))).toEqual(action);
  for (const bad of ['', 'move', 'move 0', 'move 1 dynamax', 'switch x', 'pass']) expect(() => choiceToAction(bad)).toThrow(TypeError);
});
it('sameAction ignores possiblyIllegal and nothing else', () => { /* ... */ });
it('provenanceOf keeps commit, dirty, node, os and packages only', () => {
  expect(Object.keys(provenanceOf(MANIFEST)).sort()).toEqual(['commit', 'dirty', 'node', 'os', 'packages']);
});
```

  `observe.test.ts`, on a seeded `gen9randombattle` battle advanced with `step`:

```ts
it('holds exactly the six fields, as plain data', () => {
  const o = playerObservation(battle, FORMAT, 'p1', { handed: [] }, null);
  expect(Object.keys(o).sort()).toEqual(['format', 'legalActions', 'newLines', 'refused', 'request', 'side']);
  expect(JSON.parse(JSON.stringify(o))).toEqual(o);
  expect(o.request).toBe(requestOf(battle, 'p1'));
  expect(o.legalActions).toEqual(legalActions(battle, 'p1', 'player'));
  expect(o.newLines).toEqual(playerLogOf(battle, 'p1'));
});
it('hands each line over once', () => {
  // first observation: all lines; step one turn; second observation: only the lines added; a third with no step: []
});
it('is not changed by what an agent does to an earlier observation', () => { /* mutate the first; the next is unaffected */ });
it('throws StreamRewrittenError when a handed line no longer matches', () => {
  const stream = { handed: [] as string[] };
  playerObservation(battle, FORMAT, 'p1', stream, null);
  stream.handed[0] = 'changed';
  expect(() => playerObservation(battle, FORMAT, 'p1', stream, null)).toThrow(StreamRewrittenError);
});
```

- [ ] **Step 2 to 4:** Fail; create the package and `npm install`; implement; both files, `check:boundaries` and `typecheck` pass.
- [ ] **Step 5:** Commit.

### Task S1-12: `playGame`, when nothing goes wrong; the wave's close-out

**model: sonnet**

**Files:**
- Create: `packages/arena/src/game.ts`, `packages/arena/test/helpers.ts`
- Modify: `packages/arena/src/index.ts`
- Test: `packages/arena/test/game.test.ts`
- Create: `docs/decisions/0020-the-arena-game-loop-and-its-record.md`

**Interfaces:**
- Consumes: `choose`, `create`, `statusOf`, `logOf` from `sim-adapter`; `getFormat` from `formats`; S1-11's functions.
- Produces:

```ts
export interface PlayGameOptions {
  readonly format: FormatId;
  readonly seed: Seed;
  readonly teams: Readonly<Record<SideId, RecordTeam>>;
  readonly agents: Readonly<Record<SideId, PlayerAgent>>;      // widened to PlayerAgent | OracleAgent in S1-20
  readonly agentSeeds: Readonly<Record<SideId, number>>;
  readonly provenance: Provenance;
  readonly pair?: { readonly index: number; readonly game: 0 | 1 };
}
export function playGame(options: PlayGameOptions): GameRecord;
```

  Loop of spec 6.5: at each decision point, build the observation of every side whose `legalActions(...)` is non-empty and ask its agent, all before any submission; then `choose` for `p1`, then `p2`; append one `accepted` event per submission. `getFormat`, `create` and `agent.start` errors are thrown to the caller. Refusals and failures are S1-13 and S1-14; in this task any error from `choose` or an agent may propagate.
- Produces, in `test/helpers.ts` (used by every later arena test):

```ts
export const PROVENANCE: Provenance;                 // a fixed value, no git call
export const FOUR_FORMATS: readonly FormatId[];      // gen9randombattle, gen7randombattle, gen9ou, gen9nationaldexag
/** Game `game` of the format: battle seed seed4(810_000 + game); generated teams from seed4(820_000 + 2*game) and
 *  the next, or the format's two fixture teams taking turns as p1 (spec 7, test 5). */
export function gameOptions(format: FormatId, game: number, agents: Record<SideId, PlayerAgent>): PlayGameOptions;
export function set(headline: string, details: readonly string[], moves: readonly string[]): string;
export function team(...sets: string[]): string;
export function fixedTeam(packed: string): RecordTeam;   // source { kind: 'fixture', id: 'test' }
```

- [ ] **Step 1: Failing tests.**

```ts
it('plays a game to its end and records it', () => {
  const record = playGame(gameOptions(RANDOM, 0, { p1: random, p2: movesFirst }));
  expect(record).toMatchObject({ schema: 1, label: 'player', format: RANDOM, pair: null, compromised: null });
  expect(record.result.ended).toBe(true);
  expect(['p1', 'p2', 'tie']).toContain(record.result.winner);
  expect(record.logHash).toMatch(/^[0-9a-f]{64}$/);
  expect(record.events.every((e) => e.outcome === 'accepted')).toBe(true);
  expect(record.agents.p1).toEqual({ kind: 'player', id: 'random', version: '1', settings: {}, datasets: [], seed: expect.any(Number) });
  expect(record.provenance).toEqual(PROVENANCE);
});
it('the same options give the same record, and the record survives JSON', () => {
  const a = playGame(gameOptions(RANDOM, 1, AGENTS));
  expect(playGame(gameOptions(RANDOM, 1, AGENTS))).toStrictEqual(a);
  expect(JSON.parse(JSON.stringify(a))).toStrictEqual(a);
});
it('asks every side that has to act before it submits anything', () => {
  // two recording agents: at a decision point where both act, both observations hold the same last '|turn|' line
});
it('asks only the side that has to act', () => {
  // over games 0-4, at least one decision point had exactly one agent asked, and every game ended
});
it('starts a team-preview format with default from both sides', () => {
  const record = playGame(gameOptions(OU, 0, AGENTS));
  expect(record.events.slice(0, 2).map((e) => e.choice)).toEqual(['default', 'default']);
});
it('throws for a format that is not registered, and for an agent that will not start', () => {
  expect(() => playGame({ ...gameOptions(RANDOM, 0, AGENTS), format: toFormatId('gen8ou') })).toThrow(/not registered/);
  // an agent whose start throws: playGame throws that error
});
```

- [ ] **Step 2 to 4:** Fail, implement, pass; set timeouts from measured times.
- [ ] **Step 5:** Wave close-out. Decision 0020 records the record schema as built and the helper seeds. Commit.

---

## Wave 4: `stage1/failures`

### Task S1-13: Ordinary refusals

**model: sonnet**

**Files:**
- Modify: `packages/arena/src/game.ts`
- Test: `packages/arena/test/refusals.test.ts`

**Interfaces:**
- Produces: in `playGame`, when `choose` throws `IllegalChoiceError` for an action that was listed with `possiblyIllegal: true`: append a `refused` event; build a new observation for that side with `refused: { action, reason }` (its `newLines` is empty, its request and list come from the battle as the refusal left it); if the refused action is still on the new list, compromise as `choice-refused` (S1-14 gives the mechanics; until then, throw); otherwise ask the agent again and submit. `p1` is settled before `p2` is submitted.

- [ ] **Step 1: Failing tests,** in National Dex AG with hand-built teams (`fixedTeam(team(...))`) and scripted agents written in the test file (`scripted(pick: (o: PlayerObservation, calls: number) => Action)`, which also keeps every observation it was given):

```ts
it('Arena Trap: the switch is refused, the agent is asked again with the updated request, the game goes on', () => {
  // p1: Pikachu, Blissey. p2: Dugtrio with Arena Trap. p1 picks a flagged switch once, then its first listed action.
  expect(record.compromised).toBeNull();
  expect(record.result.ended).toBe(true);
  const i = record.events.findIndex((e) => e.outcome === 'refused');
  expect(record.events[i]).toMatchObject({ side: 'p1', choice: 'switch 2', reason: expect.stringMatching(/trapped/) });
  expect(record.events[i + 1]).toMatchObject({ side: 'p1', outcome: 'accepted' });
  const again = p1.observations.find((o) => o.refused !== null)!;
  expect(again.refused).toEqual({ action: { kind: 'switch', slot: 2 }, reason: expect.stringMatching(/trapped/) });
  expect(again.newLines).toEqual([]);
  expect(JSON.parse(again.request).active[0].trapped).toBe(true);
  expect(again.legalActions.some((a) => a.kind === 'switch')).toBe(false);
  // p2 was asked once at that decision point, and none of its observations has refused set
});
it('Imprison: the disabled move is refused once and the game goes on', () => {
  // p1: Mew (Imprison, Seismic Toss) uses Imprison then Seismic Toss. p2: Blissey (Seismic Toss, Soft-Boiled)
  // tries the flagged move 1 once, then takes its last listed action.
  // one refused event for p2 'move 1' matching /disabled/; compromised null
});
it('both sides refused at one decision point: p1 is settled first, then p2', () => {
  // Dugtrio with Arena Trap on both sides, each with a second Pokémon; both agents try a flagged switch once.
  // events at that point: p1 refused, p1 accepted, p2 refused, p2 accepted; compromised null; the game ends
});
```

- [ ] **Step 2 to 4:** Fail, implement, pass; explicit timeouts.
- [ ] **Step 5:** Commit.

### Task S1-14: Games compromised by an agent

**model: sonnet**

**Files:**
- Modify: `packages/arena/src/game.ts`
- Test: `packages/arena/test/compromised.test.ts`

**Interfaces:**
- Produces: `playGame` never throws once the battle exists. It stops at the first of: an answer that fails `jsonCopy`, is not an `Action`, or matches no listed action by `sameAction` (`agent-unlisted-action`, `detail` = the JSON text of the answer or `null` when it has none, nothing submitted); an agent throwing `AdapterError` (`calculator-error`, `detail` = its `reason`); an agent throwing anything else (`agent-error`). The record then has `result.winner: null`, `result.ended: false`, `result.turns` and `logHash` as the battle stands, and no further event.

- [ ] **Step 1: Failing tests,** each with a faulty agent that behaves as `random` until its third decision (`it.each`):

| Third answer | `reason` | `detail` |
| --- | --- | --- |
| `{ kind: 'move', slot: 9 }` | `agent-unlisted-action` | `'{"kind":"move","slot":9}'` |
| `{ kind: 'switch', slot: 1, modifier: 'mega' }` | `agent-unlisted-action` | its JSON text |
| `'move 1'` | `agent-unlisted-action` | `'"move 1"'` |
| `undefined` | `agent-unlisted-action` | `null` |
| `NaN` | `agent-unlisted-action` | `'null'` |
| `() => 1` | `agent-unlisted-action` | `null` |
| an object that refers to itself | `agent-unlisted-action` | `null` |
| throws `new Error('boom')` | `agent-error` | `null` |
| throws `new AdapterError('calculator-exception', 'no')` | `calculator-error` | `'calculator-exception'` |

  For each: `record.compromised` matches `{ reason, side: 'p1', detail }`; `record.result` is `{ ended: false, winner: null, turns: expect.any(Number) }`; the number of events equals the number submitted before the fault; neither agent is called afterwards; `playGame` did not throw.
- [ ] **Step 2 to 4:** Fail, implement, pass.
- [ ] **Step 5:** Commit.

### Task S1-15: Games compromised by the simulator or the stream

**model: sonnet**

**Files:**
- Modify: `packages/arena/src/game.ts`
- Test: `packages/arena/test/compromised-adapter.test.ts`

**Interfaces:**
- Produces: `choice-refused` when `choose` throws `IllegalChoiceError` for an action that was not flagged, or for a flagged one that is still listed afterwards (event `refused`); `simulator-error` when `choose`, `legalActions`, `requestOf`, `playerLogOf` or `statusOf` throw anything else (event `failed` when it was a submission); `stream-rewritten` on `StreamRewrittenError` (`side` = the side whose stream changed).

- [ ] **Step 1: Failing tests.** No real position produces these, so this file replaces parts of the adapter: `vi.mock('@battlelens/sim-adapter', async (original) => ({ ...(await original()), ... }))`, with the replaced function switched on by a variable each test sets.
  - `choice-refused`: `legalActions` adds `{ kind: 'move', slot: 1, modifier: 'mega' }` to `p1`'s list for a Pokémon that cannot Mega Evolve; the agent picks it. Expect `compromised.reason` `'choice-refused'`, `side: 'p1'`, last event `{ outcome: 'refused' }`, winner `null`.
  - A flagged action that stays listed: `legalActions` returns the Arena Trap switch with `possiblyIllegal: true` again after the refusal. Expect `'choice-refused'`, and the agent was asked once.
  - `simulator-error`: `choose` throws `new SimulatorError('x')` on its fifth call. Expect `'simulator-error'`, last event `{ outcome: 'failed', message: 'x' }`.
  - `stream-rewritten`: `playerLogOf` returns its real lines with line 0 changed from its third call for `p2`. Expect `'stream-rewritten'`, `side: 'p2'`, no event after it.
- [ ] **Step 2 to 4:** Fail, implement, pass. Confirm `packages/arena/test/game.test.ts` and `refusals.test.ts` still pass.
- [ ] **Step 5:** Commit.

### Task S1-16: Plain data in four formats; the wave's close-out

**model: sonnet**

**Files:**
- Test: `packages/arena/test/plain-data.test.ts`
- Create: `docs/decisions/0021-refusals-and-compromised-games.md`

- [ ] **Step 1: Test** (expected to pass against the existing code; if it fails, the fault is in `game.ts` or `observe.ts`). `tierSize({ smoke: 3, full: 20 })` games in each of `FOUR_FORMATS`:

```ts
function inspecting(inner: PlayerAgent, problems: string[]): PlayerAgent {
  return { ...inner, start: (game) => {
    const decide = inner.start(game);
    return function (...args: [PlayerObservation]) {
      const o = args[0];
      if (args.length !== 1) problems.push(`called with ${args.length} arguments`);
      if (Object.keys(o).sort().join() !== 'format,legalActions,newLines,refused,request,side') problems.push(`keys: ${Object.keys(o)}`);
      if (JSON.stringify(JSON.parse(JSON.stringify(o))) !== JSON.stringify(o)) problems.push('not plain data');
      return decide(o);
    };
  } };
}
it.each(FOUR_FORMATS)('%s: every observation is plain data with the six fields', ...);   // problems toEqual []; no game compromised
it('an agent that wrecks its observation does not change the game', () => {
  // wrapper that, after deciding, empties o.legalActions and pushes onto o.newLines; record toStrictEqual the record without the wrapper
});
```

- [ ] **Step 2:** Run in both tiers; set timeouts.
- [ ] **Step 3:** Wave close-out. Decision 0021 records the refusal rule and the six reasons as built, and that three of them are tested by replacing adapter functions because no real position reaches them. Update `docs/INFORMATION_BOUNDARIES.md` section 4 and the table in section 6 for what now enforces the player view. Commit.

---

## Wave 5: `stage1/replay`

### Task S1-17: `replayGame`

**model: sonnet**

**Files:**
- Create: `packages/arena/src/replay.ts`
- Modify: `packages/arena/src/index.ts`
- Test: `packages/arena/test/replay.test.ts`

**Interfaces:**
- Produces: `replayGame(record: GameRecord): string[]`, the list of problems, empty when the record replays (spec 6.9). It creates the battle from `record.format`, `seed` and `teams`, submits each event with `choose(battle, side, choiceToAction(choice))`, compares each outcome (and a refusal's reason), then compares `logHash`, `result.ended`, `result.winner` and `result.turns`. It stops at the first event that ends differently.

- [ ] **Step 1: Failing tests.**

```ts
it('a played record replays, also after a JSON round trip', () => {
  const record = playGame(gameOptions(RANDOM, 0, AGENTS));
  expect(replayGame(record)).toEqual([]);
  expect(replayGame(JSON.parse(JSON.stringify(record)))).toEqual([]);
});
it('a record with a refused event replays', () => { /* the Arena Trap game of S1-13 */ });
it('a compromised record replays up to where it stopped', () => { /* an agent-unlisted-action game of S1-14 */ });
it.each([
  ['a changed winner', (r) => ({ ...r, result: { ...r.result, winner: 'tie' } }), /winner/],
  ['a changed log hash', (r) => ({ ...r, logHash: '0'.repeat(64) }), /log hash/],
  ['a dropped last event', (r) => ({ ...r, events: r.events.slice(0, -1) }), /./],
  ['a refused event recorded as accepted', /* in the Arena Trap record */, /refused/],
  ['an accepted event recorded as refused', /* first event */, /accepted/],
])('reports %s', (_name, change, pattern) => {
  expect(replayGame(change(record)).join('\n')).toMatch(pattern);
});
```

- [ ] **Step 2 to 4:** Fail, implement, pass.
- [ ] **Step 5:** Commit.

### Task S1-18: Determinism, replay and action variants in four formats; the wave's close-out

**model: sonnet**

**Files:**
- Test: `packages/arena/test/determinism.test.ts`
- Create: `docs/decisions/0022-determinism-and-replay-in-four-formats.md`

- [ ] **Step 1: Test.** For each of `FOUR_FORMATS`, `n = tierSize({ smoke: 5, full: 50 })` games with `random` and `movesFirst` taking turns as `p1` (`optionsFor(format, game)` is `gameOptions` with `movesFirst` as `p1` in even games and as `p2` in odd ones):

```ts
it.each(FOUR_FORMATS)('%s: played twice the records are equal, and each replays', { timeout: /* measured */ }, (format) => {
  for (let game = 0; game < n; game++) {
    const record = playGame(optionsFor(format, game));
    expect(playGame(optionsFor(format, game))).toStrictEqual(record);
    expect(replayGame(record)).toEqual([]);
    expect(record.compromised).toBeNull();
  }
});
it.each(Object.entries(PINNED))('%s: game 0 has the pinned log hash on every system', (format, hash) => {
  expect(playGame(optionsFor(toFormatId(format), 0)).logHash).toBe(hash);
});
it('the gimmicks are used where the format has them', () => {
  // count accepted events whose choice ends in ' mega', ' zmove', ' terastallize' over the sample of each format
  // gen7randombattle: mega >= 1 and zmove >= 1; gen9nationaldexag: mega >= 1 and zmove >= 1;
  // gen9randombattle, gen9ou, gen9nationaldexag: terastallize >= 1
});
it('Ultra Burst is used and replays', () => {
  // gen7randombattle, p1: Necrozma-Dusk-Mane @ Ultranecrozium Z (Photon Geyser, Earthquake) with movesFirst; p2: Blissey with random
  // some accepted event of p1 ends in ' ultra'; replayGame(record) is []
});
```

- [ ] **Step 2:** Run once with `PINNED` empty, read the four hashes from the failure output, put them in `PINNED`, run again in both tiers. The values are produced on Windows; CI on Linux confirms them. A compromised game in the sample (a `stream-rewritten`, for example) is a finding: report it to the owner with the game number; do not change the sample to avoid it.
- [ ] **Step 3:** Wave close-out. Decision 0022 records the sample sizes, the four pinned hashes and the gimmick counts measured. Commit.

---

## Wave 6: `stage1/oracle`

### Task S1-19: Find a real position the calculator refuses

**model: sonnet** (no production code; a stop point)

**Files:**
- Create: nothing in the repository. Scripts go in the session scratchpad.

- [ ] **Step 1:** Look for a battle position, reached by `create` and `choose` in a registered Generation 9 format with any team `create` accepts, in which `damageRolls` throws for the active Pokémon (spec 7, test 4). Candidates, in order: a species `fieldableSpecies(toFormatId('gen9nationaldexag'))` lists and `supportsSpecies` rejects; a transformed Pokémon whose stats the calculator cannot reach (`packages/calc-adapter/src/index.ts:300-304`); a Pokémon whose HP is above the calculator's maximum (`:307-312`).
- [ ] **Step 2:** Report the team texts, the choices that reach the position and the error's `reason` and message. This goes into decision 0023 and into S1-22's test.
- [ ] **Step 3:** If no candidate works, stop. Tell the owner what was tried; the oracle wave does not go on without a ruling.

### Task S1-20: The oracle interface in `arena`

**model: sonnet**

**Files:**
- Create: `packages/arena/src/oracle.ts`
- Modify: `packages/arena/src/observe.ts`, `packages/arena/src/game.ts`, `packages/arena/src/index.ts`
- Test: `packages/arena/test/oracle.test.ts`

**Interfaces:**
- Produces: `OracleObservation` and `OracleAgent` exactly as in spec 6.4 (`truth: BattleTruth`, `legalActions` from view `'omniscient'`, no `refused` field); `export type Agent = PlayerAgent | OracleAgent`; `oracleObservation(battle, format, side, stream): OracleObservation` in `observe.ts` (same stream rule, `jsonCopy` of the whole value); `PlayGameOptions.agents` becomes `Record<SideId, Agent>`; `record.label` is `'oracle'` when either agent's `kind` is `'oracle'`; `record.agents[side].kind` is the agent's kind.

- [ ] **Step 1: Failing tests,** with a stub oracle agent defined in the test (takes its first listed action, keeps its observations):

```ts
it.each([['p1'], ['p2']])('a game with an oracle agent as %s is labelled oracle', ...);
it('a game between player agents is labelled player', ...);
it('the oracle is given the truth as plain data and a list without doubts', () => {
  for (const o of oracle.observations) {
    expect(Object.keys(o).sort()).toEqual(['format', 'legalActions', 'newLines', 'request', 'side', 'truth']);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(o.legalActions.every((a) => !('possiblyIllegal' in a))).toBe(true);
  }
  expect(oracle.observations[0].truth.sides.p2.team).toHaveLength(6);
});
it('the player agent in the same game is given no truth', () => { /* no observation has a 'truth' key */ });
```

- [ ] **Step 2 to 4:** Fail, implement, pass; `plain-data.test.ts` and `determinism.test.ts` still pass.
- [ ] **Step 5:** Commit.

### Task S1-21: Package `oracle-agents` with `oracle-max-damage`

**model: sonnet**

**Files:**
- Create: `packages/oracle-agents/package.json` (dependencies `@battlelens/core`, `sim-adapter`, `calc-adapter`, `arena`), `src/index.ts`, `src/max-damage.ts`
- Modify: `scripts/check-boundaries.mjs` (row `'oracle-agents': ['core', 'sim-adapter', 'calc-adapter', 'arena']`), `scripts/test/check-boundaries.test.ts` (add `'oracle-agents'` at :125; one test that it may not import `tracker`, `formats` or `agents`), `package-lock.json`
- Test: `packages/oracle-agents/test/max-damage.test.ts`

**Interfaces:**
- Consumes: `OracleAgent`, `OracleObservation` from `@battlelens/arena`; `damageRolls` from `@battlelens/calc-adapter`; `moveInfo` from `@battlelens/sim-adapter`.
- Produces: `export const oracleMaxDamage: OracleAgent`, `info = { id: 'oracle-max-damage', version: '1', settings: {}, datasets: [] }`. `start` throws an `Error` matching `/Generation 9/` unless the format id starts with `gen9`. Rule of spec 6.7: among the listed plain moves whose `moveInfo(format, id).category` is not `'Status'` (the id is `truth.sides[side].active.moves[slot - 1].id`), the highest score, lowest slot on a tie; score = mean of `rolls` for `kind: 'single'`, sum of the means of `hits` for `kind: 'multi'`. With no such move, the first listed move; with no move, the first listed action. The query is built from the truth the way `packages/testkit/src/differential.ts:199-207` builds it (attacker and defender `{ active, conditions }`, the field from `truth.weather` and `truth.terrain`). No `try` around `damageRolls`.

- [ ] **Step 1: Failing tests.** Each plays one game in National Dex AG through `playGame` against a stub and reads `p1`'s first event after team preview:

```ts
it('picks the move that does the most damage', () => {
  // Pikachu (Quick Attack, Thunderbolt) against Blissey -> 'move 2'
});
it('picks another move when the strongest does nothing', () => {
  // Pikachu (Thunderbolt, Quick Attack) against Dugtrio (Ground) -> 'move 2'
});
it('takes the first listed move when it has only status moves', () => { /* Blissey (Soft-Boiled) -> 'move 1' */ });
it('never uses a gimmick', () => { /* no event of p1 has a modifier although Terastallization is offered */ });
it('will not start outside Generation 9', () => {
  expect(() => oracleMaxDamage.start({ format: toFormatId('gen7randombattle'), side: 'p1', seed: 1 })).toThrow(/Generation 9/);
});
```

- [ ] **Step 2 to 4:** Fail; create the package, `npm install`; implement; tests, `check:boundaries`, `typecheck` pass.
- [ ] **Step 5:** Commit.

### Task S1-22: A calculator error compromises a real game; the wave's close-out

**model: sonnet**

**Files:**
- Test: `packages/oracle-agents/test/calculator-error.test.ts`
- Create: `docs/decisions/0023-the-oracle-interface-and-the-calculator-rule.md`

- [ ] **Step 1: Test,** with the position S1-19 found:

```ts
it('a damage query the calculator refuses compromises the game; it is never scored as zero', () => {
  const record = playGame({ /* the teams and format of S1-19; p1: oracleMaxDamage; p2: a stub that plays the choices that reach the position */ });
  expect(record.label).toBe('oracle');
  expect(record.compromised).toMatchObject({ reason: 'calculator-error', side: 'p1', detail: /* the reason S1-19 reported */ });
  expect(record.result).toMatchObject({ ended: false, winner: null });
  expect(replayGame(record)).toEqual([]);
});
```

- [ ] **Step 2:** Run it. It should pass against S1-14 and S1-21; if it does not, the fault is there.
- [ ] **Step 3:** Wave close-out. Decision 0023 records the oracle interface, the agent's rule, and the position from S1-19. Update `docs/ARCHITECTURE.md` (the three packages, the import table) and `docs/INFORMATION_BOUNDARIES.md` (section 2: where ground truth may now go). Commit.

---

## Wave 7: `stage1/pairs`

### Task S1-23: `playMatch`

**model: sonnet**

**Files:**
- Create: `packages/arena/src/match.ts`
- Modify: `packages/arena/src/index.ts`
- Test: `packages/arena/test/match.test.ts`

**Interfaces:**
- Produces:

```ts
export interface MatchPair { readonly seed: Seed; readonly teams: Readonly<Record<SideId, RecordTeam>> }
export interface PlayMatchOptions {
  readonly format: FormatId;
  readonly agents: readonly [a: Agent, b: Agent];
  readonly pairs: readonly MatchPair[];
  readonly provenance: Provenance;
}
/** Two records per pair, in order: pair 0 game 0, pair 0 game 1, pair 1 game 0, ... */
export function playMatch(options: PlayMatchOptions): GameRecord[];
export function agentSeed(seed: Seed, side: SideId, game: 0 | 1): number;
```

  Game 0: `a` is `p1`, `b` is `p2`. Game 1: `b` is `p1`, `a` is `p2`. Teams stay on their sides. `agentSeed`:

```ts
let h = 0;
for (const v of seed) h = (Math.imul(h, 31) + v) >>> 0;
return (Math.imul(h, 4) + (side === 'p2' ? 1 : 0) + 2 * game) >>> 0;
```

  `playMatch` throws when `a.info.id === b.info.id` (a pair cannot then be scored).

- [ ] **Step 1: Failing tests.**

```ts
it('plays each pair twice with the agents swapped and the teams in place', () => {
  const records = playMatch({ format: RANDOM, agents: [movesFirst, random], pairs: pairs(3), provenance: PROVENANCE });
  expect(records.map((r) => r.pair)).toEqual([0, 0, 1, 1, 2, 2].map((index, i) => ({ index, game: i % 2 })));
  for (let k = 0; k < 3; k++) {
    const [first, second] = [records[2 * k]!, records[2 * k + 1]!];
    expect([first.agents.p1.id, first.agents.p2.id]).toEqual(['moves-first', 'random']);
    expect([second.agents.p1.id, second.agents.p2.id]).toEqual(['random', 'moves-first']);
    expect(second.teams).toEqual(first.teams);
    expect(second.seed).toEqual(first.seed);
    expect(first.agents.p1.seed).toBe(agentSeed(first.seed, 'p1', 0));
  }
});
it('agentSeed differs by side and by game, and is a 32-bit unsigned integer', ...);
it('the same match twice gives the same records, and every record replays', ...);
it('refuses two agents with the same id', ...);
```

- [ ] **Step 2 to 4:** Fail, implement, pass.
- [ ] **Step 5:** Commit.

### Task S1-24: `pairStatistics`; the wave's close-out

**model: sonnet**

**Files:**
- Create: `packages/arena/src/statistics.ts`
- Modify: `packages/arena/src/index.ts`
- Test: `packages/arena/test/statistics.test.ts`
- Create: `docs/decisions/0024-paired-matches-and-pair-statistics.md`

**Interfaces:**
- Produces:

```ts
export interface PairStatistics {
  readonly agent: string;
  readonly opponent: string;
  readonly pairs: { readonly played: number; readonly complete: number; readonly incomplete: number };
  readonly compromisedGames: Readonly<Partial<Record<CompromiseReason, number>>>;
  readonly meanPairScore: number | null;       // null with no complete pair
  readonly interval: { readonly level: 0.95; readonly low: number; readonly high: number; readonly resamples: 10000; readonly seed: number } | null;
  readonly pairScores: Readonly<Record<'0' | '0.25' | '0.5' | '0.75' | '1', number>>;
}
export function pairStatistics(records: readonly GameRecord[], options: { readonly agent: string; readonly bootstrapSeed: number }): PairStatistics;
```

  Game score of the agent: 1 for a win, 0.5 for a tie, 0 for a loss; pair score: the mean of its two. Bootstrap: with `n` complete pairs and `random = mulberry32(bootstrapSeed)`, each of 10,000 resamples draws `n` pair scores at index `Math.floor(random() * n)` and takes their mean; the means are sorted ascending; `low` is the 250th value (index 249) and `high` the 9,750th (index 9749).
  It throws a `TypeError` when: a record has `pair: null`; a pair index does not have exactly two records, with `game` 0 and 1; the two games of a pair do not have the same two agent ids on opposite sides; `agent` is not one of the two ids; the records name more than two agent ids.

- [ ] **Step 1: Failing tests,** on hand-made records (`fake(index, game, winner, compromised?)` in the test file: agent `'a'` is `p1` in game 0 and `p2` in game 1):

```ts
it('scores pairs, not games', () => {
  // pairs: a wins both; a wins both; split; a loses both
  const s = pairStatistics(records, { agent: 'a', bootstrapSeed: 1 });
  expect(s.meanPairScore).toBe(0.625);
  expect(s.pairs).toEqual({ played: 4, complete: 4, incomplete: 0 });
  expect(s.pairScores).toEqual({ '0': 1, '0.25': 0, '0.5': 1, '0.75': 0, '1': 2 });
  expect(s.interval!.low).toBeLessThanOrEqual(0.625);
  expect(s.interval!.high).toBeGreaterThanOrEqual(0.625);
});
it('a tie is half a game', () => { /* win + tie -> pair score 0.75 */ });
it('leaves a pair with a compromised game out and counts it', () => {
  // 3 pairs, one with an 'agent-error' game: pairs { played: 3, complete: 2, incomplete: 1 }; compromisedGames { 'agent-error': 1 }; the mean is over the other two
});
it('the same seed gives the same interval, and a different seed may not', ...);
it('all pairs won gives the interval [1, 1]', ...);
it('no complete pair gives no statistic', () => {
  expect(s.meanPairScore).toBeNull();
  expect(s.interval).toBeNull();
});
it.each([
  ['a record without a pair'], ['a pair with one game'], ['a pair with three games'],
  ['two games of a pair with the agents on the same sides'], ['an agent id that is not in the records'], ['three agent ids'],
])('throws for %s', ...);
```

- [ ] **Step 2 to 4:** Fail, implement, pass.
- [ ] **Step 5:** Wave close-out. Decision 0024 records the pair design, the agent-seed rule, the bootstrap rule and what the interval does not show (it is zero-width when every pair has the same score). Commit.

---

## Wave 8: `stage1/baseline`

### Task S1-25: The baseline suite

**model: sonnet**

**Files:**
- Create: `bench/suites/baseline/suite.ts`, `bench/suites/baseline/run.ts`
- Modify: `package.json` (script `"bench:baseline": "node --import tsx bench/suites/baseline/run.ts"`)
- Test: `bench/test/baseline.test.ts`

**Interfaces:**
- Consumes: `playMatch`, `pairStatistics`, `provenanceOf` from `@battlelens/arena`; `random`, `movesFirst`; `oracleMaxDamage`; `buildResultManifest` from `core`; `generateTeam` from `sim-adapter`; `seed4` from `testkit`; `createResultFolder`, `resultFolderName`, `writeResultFile` from `../throughput/results.js` (imported, not moved).
- Produces:

```ts
export const FORMAT: FormatId;                 // gen9randombattle
export const DEFAULT_PAIRS = 200;
export const BOOTSTRAP_SEED = 20261203;
export interface Match { readonly agents: readonly [Agent, Agent] }
export const MATCHES: readonly Match[];        // [movesFirst, random], [oracleMaxDamage, movesFirst], [oracleMaxDamage, random]
export interface RunBaselineOptions {
  readonly repoRoot: string; readonly resultsRoot: string; readonly at: Date;
  readonly pairs: number; readonly command: readonly string[];
  readonly matches?: readonly Match[];         // tests pass their own
}
export function runBaseline(options: RunBaselineOptions): { folders: Partial<Record<GameLabel, string>>; lines: string[] };
export function writeLabelFolder(resultsRoot: string, label: GameLabel, at: Date, manifest: ResultManifest,
  records: readonly GameRecord[], summary: readonly PairStatistics[]): string;
```

  Pair `k` (the same pairs for every match): battle seed `seed4(1_000_000 + k)`; teams `generateTeam(FORMAT, seed4(2_000_000 + 2 * k))` and `seed4(2_000_000 + 2 * k + 1)`, each with source `{ kind: 'generated', seed }`. The manifest is built before any folder exists (as `bench/suites/throughput/suite.ts:276-279`), with packages `pokemon-showdown`, `@smogon/calc`, `@pkmn/client`, `@pkmn/protocol`, `@pkmn/data`, `@pkmn/dex`, `tsx`, and seeds `{ battle, teams }`. Folders: `<resultsRoot>/player/<stamp>-baseline/` and `<resultsRoot>/oracle/<stamp>-baseline/`, each with `manifest.json`, `games.jsonl` (one record per line, in match order) and `summary.json`. A label with no match gets no folder. `writeLabelFolder` throws before creating the folder when a record's label is not `label`. `run.ts` follows `bench/suites/throughput/run.ts`: options `--pairs <n>`, `--results-dir <dir>`, `--stamp <YYYYMMDDTHHMMSSZ>`; exit 0 when it ran, 1 when it could not (an existing folder included), 2 for bad arguments. One printed line per match: both ids, the mean pair score, the interval, complete pairs of pairs played, and compromised games by reason.

- [ ] **Step 1: Failing tests,** in a temporary results folder with `pairs: 2`:

```ts
it('writes a player folder and an oracle folder, three files each', { timeout: 120_000 }, () => {
  // folders.player ends in '/player/20261203T000000Z-baseline'; each has manifest.json, games.jsonl, summary.json
  // player games.jsonl: 4 lines, all label 'player'; oracle: 8 lines, all 'oracle'; each line is a record that replays
  // summary.json: one PairStatistics per match of that label, each with pairs.played 2
});
it('refuses to write into an existing folder and plays nothing', () => { /* same `at` again throws /refusing/ */ });
it('refuses a record in the wrong folder', () => {
  expect(() => writeLabelFolder(root, 'player', AT, MANIFEST, [oracleRecord], [])).toThrow(/label/);
});
it('counts a compromised game and still succeeds', () => {
  // matches: [[faulty, random]] where faulty throws on its third decision of every game
  // summary.json[0].compromisedGames has 'agent-error' > 0; pairs.incomplete > 0; lines[0] names the count
});
it('run.ts exits 2 for a bad argument', { timeout: 30_000 }, () => { /* spawn with --pairs x */ });
```

- [ ] **Step 2 to 4:** Fail, implement, pass; `npm run check:boundaries` passes.
- [ ] **Step 5:** Run `npm run bench:baseline -- --results-dir <a scratchpad folder>` once at the default size from a clean tree; keep the printed lines for the decision record. Do not commit the results. Commit the code.

### Task S1-26: Stage 1 documents and close-out

**model: sonnet**

**Files:**
- Modify: `docs/ARCHITECTURE.md` (section 1: the three packages and the suite; section 2: the import table; section 3: compromised games; section 6 and "Stage 1 arena requirements": rewritten as what exists, each requirement with the test that shows it, and the rule that a dataset builder drops every compromised record), `docs/INFORMATION_BOUNDARIES.md` (sections 2, 4 and 6), `docs/REPRODUCING.md` (the `npm run bench:baseline` row; the state table; measured test counts), `README.md`
- Create: `docs/decisions/0025-the-baseline-suite.md`

- [ ] **Step 1:** Write the documents from the code as it is, not from the spec. Every number (test files, tests, sample sizes, the baseline lines) is measured in this session.
- [ ] **Step 2:** Decision 0025 records the suite's seeds, the default size, the lines of the run in S1-25 with their compromised counts, and what the numbers do and do not show (scripted agents; one format; the oracle rows use ground truth).
- [ ] **Step 3:** Check the spec's table of requirements (spec 7) line by line against the tests that exist. Anything unmet is reported to the owner, not papered over.
- [ ] **Step 4:** Wave close-out, then tell the owner Stage 1 is complete and what is left open (spec 11, and the owner's decisions on teams and the license).
