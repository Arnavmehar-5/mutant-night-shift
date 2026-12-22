# Review 3: make `test/e2e.test.ts` pass

Job 1 compiled but skipped several instructions, so a real cycle cannot run. The goal is now
measurable: `npx vitest run test/e2e.test.ts` must pass. Never edit that file, never
special-case it, and never skip a test. It runs `node dist/index.js` as a real process.

## Entry points and settings
- `dist/index.js` with no arguments runs the worker in that one process, writes the morning
  report and exits 0. `dist/index.js supervise` starts the worker as a child process and
  restarts it after a crash. `npm start` uses `supervise`.
- New settings: `RUNS_DIR` (default `./runs`) and `MAX_CYCLES` (default 0, meaning no limit).
  When MAX_CYCLES is reached the shift is over and the worker exits 0 at once.
- `TARGET_TEST_COMMAND` is a JSON array, or a plain string split on spaces.
- `isTestFile` must also accept `.mjs`, `.cjs` and `.mts`.
- Create RUNS_DIR if it is missing. Do not print or store the API key anywhere.

## Data flow, exactly
The input of a cycle: `cycleId, shiftId, targetRepo, targetTestCommand, tirionBin,
tirionTimeoutSeconds, worktreePath, branchName, file, source, tried`.
`worktreePath` is `<WORKTREE_BASE_DIR>/<shiftId>/cycle-<cycleId>`. It is never empty.

| Step | Receives | Returns |
|---|---|---|
| pick (agent) | `File: {{input.file}}`, `{{input.source}}`, `{{input.tried}}` | text |
| plant (tool) | `proposal: "{{nodes.pick.content}}"` (a STRING) and input fields | `{ next, outcome, message, bug }` |
| write_test (tool) | `next` and `bug` from `nodes.plant.content` | `{ next, outcome, message, testFiles }` |
| verify (tool) | `next`, `bug`, `testFiles` | `{ next, outcome, message, diff }` |
| review (agent) | `{{nodes.verify.content.diff}}` and the bug's reason | text |
| commit (tool) | `next`, `testFiles` from verify, `review: "{{nodes.review.content}}"` (a STRING) | `{ outcome, message }` |

- `outcome` is one of: caught, invalid, error, unverified, rejected, committed.
- A tool never throws for an expected problem. It returns `next: false` with the outcome.
  When a tool receives `next: false` it does nothing and passes the same outcome on, with
  every field present: `bug: null`, `testFiles: []`, `diff: ""`.
- `plant`: parse the string (remove code fences), validate it, check the file equals the file
  offered. Then create the worktree with `git worktree add -b <branch> <path>`; do not create
  the folder first. If it exists, reuse it and run `git checkout -- .`. Link node_modules only
  if the target has one. Never run npm. Run the baseline, plant the bug, run the tests, then
  RESTORE the file before returning.
- `write_test`: the file is already original. Do not plant the bug again.
- `verify` returns the new test's text as `diff` (read the files; they may be untracked).
- `commit` commits only `testFiles` in the worktree, with the trailer
  `Mutant-Cycle: <shiftId>/<cycleId>`, unless a line equal to it is already on the branch.
  Then remove the worktree and keep the branch.
- `src/pick-source.ts` chooses `file` using `git ls-files`: source files only, not tests,
  configuration or `.d.ts`, rotated by cycleId, at most 12,000 characters.
- Agent instructions contain no `{{...}}`. Each agent's instructions start with
  "You are the Saboteur agent" or "You are the Inspector agent". The model name in an agent
  must equal the id of the registered provider.

## Saving and resuming
- `onCheckpoint` writes the whole checkpoint to `<RUNS_DIR>/<shiftId>/checkpoint.json` (temp
  file, then rename), and logs each finished step. Delete it when the cycle ends.
- On start, if the newest shift has not ended and its process is dead, continue that shift. If
  it has checkpoint.json, keep the same cycleId, call `runner.resume(workflow, { input:
  checkpoint.state.input }, { checkpoint })`, and log `RESUMED cycle N from step X`, where X is
  `checkpoint.nextNodeIds[0]`. Remove the old hand-made checkpoint code from `state.ts`.
