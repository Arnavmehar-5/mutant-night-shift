# Review 2: what still stops a cycle from working

The Omega workflow, type check and unit tests are a good base. These gaps remain. Do ONE job
at a time, in order. After each job run `npx tsc --noEmit` and `npm test`, then stop.
Keep every file under 200 lines and every reply short.

## Job 1: split and connect the steps
- Split `src/workflow.ts` into `src/steps/plant.ts`, `src/steps/write-test.ts`,
  `src/steps/verify.ts`, `src/steps/commit.ts`, `src/agents.ts` and a short `src/workflow.ts`.
- Nothing creates the worktree, and `worktreePath` is an empty string. Compute the path and
  branch from shiftId and cycleId before the run and pass them in the input. `plant` creates
  the worktree, or reuses it if it exists, and restores the target file first.
- The agent's reply is a string, but the tools expect an object. `plant` takes
  `proposal: string`, strips code fences, parses and validates it, and returns `bug` as an
  object. Later steps use `{{nodes.plant.content.bug}}`.
- `write_test` restores the original file and leaves it restored while Tirion runs.
- If the bug was caught, or a step was skipped or rejected, `plant` returns
  `next: false`, and each later tool sees that and returns `{ skipped: true, next: false }`.
- Exit code 127, a null exit code or a timeout is an "error", never "caught".

## Job 2: real agents
- The Saboteur only receives the repo path, so it would invent code. Add
  `src/pick-source.ts`: list files with `git ls-files`, drop tests, config and type files,
  rotate through them by cycle, and pass `file` and `source` (at most 12,000 characters) in
  the input. Also pass the bugs already tried in that file.
- The Inspector is defined but never used. Replace the `review_test` tool with
  `agentStep("review", inspector, ...)`. `verify` returns the test diff for its input.
  `commit` takes the review text, parses `{approve, reason}`, and treats unreadable text or
  `approve: false` as a rejection. Put no `{{...}}` templates in agent instructions.

## Job 3: saving and resuming
- `onCheckpoint` is empty, so nothing is saved. Write the full checkpoint to
  `runs/<shiftId>/checkpoint.json` (temp file, then rename) and log each finished step there.
- On start, if that file exists for an unfinished cycle, call `runner.resume(workflow,
  { input: checkpoint.state.input }, { checkpoint })` with the same cycle number, and log
  `RESUMED cycle N from step X`. Delete the file when the cycle ends.
- The duplicate check uses `git log --oneline`, which hides trailers. Use
  `git log -n 50 --format=%B` on the cycle branch and compare whole lines.
- Record every bug and its result in state.

## Job 4: prove it
- Add `test/cycle.test.ts`. It copies `test/fixture` to a temp git repo and uses scripted
  models and a fake Tirion script. Cases: bug caught; test written and committed exactly
  once on the cycle branch; Inspector rejects; stop after `plant`, then resume in a new
  runner with one commit. The main checkout must be unchanged in every case.

## Job 5: long shift
- Fix the shift loop so a resumed cycle keeps its number, and the end time survives restarts.
- `npm start` runs the supervisor, which restarts a crashed worker. `npm run plug-test`
  kills the worker mid-step with SIGKILL and checks for a resume and a single commit.
- Morning report and status read only the real log and state. Finish the README.
