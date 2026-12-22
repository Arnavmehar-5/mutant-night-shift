# Corrections to the plan

The plan is approved with these changes. Where they differ from the plan, follow these.

1. **Tirion headless call.** `--mode auto` does not exist and exits with an error. Use:
   `tirion --prompt <text> --mode build --access workspace --cd <worktree> --timeout <s>
   --format jsonl --no-subagents --no-memory-auto-save`.
   Leave network access off, so do not pass `--allow-network`. Find the binary through a
   TIRION_BIN setting, defaulting to `$HOME/.local/bin/tirion`. Keep each session's output
   in the shift's run folder.
2. **Dependencies in worktrees.** A new git worktree has no node_modules, so the target's
   tests would fail for the wrong reason and every bug would look "caught". Link or install
   the target's dependencies in each worktree. That link must never be committed or counted
   as a changed file.
3. **Baseline check.** Run the target's unmodified tests in the worktree before planting any
   bug. If they fail or time out, stop with a clear error. A timeout or a runner that cannot
   start is an "error", never "caught".
4. **Omega resume.** In 1.9.0 it is `runner.resume(workflow, input, { checkpoint })`, not
   `resume({ checkpoint })`. Use `onCheckpoint` with durability "sync". Do not discard a
   checkpoint silently: log the reason whenever a fresh cycle replaces a resume.
5. **Worktree location.** Keep worktrees outside this project, in a folder set by .env.
   Commit logs and reports in runs/, but ignore temporary files and locks.
6. **SonarQube.** The project will be analysed by SonarQube Cloud after it is pushed to
   GitHub. Passing typecheck and tests is not the same thing, so the README must not say it
   is. Keep functions small, avoid duplication, and leave the project key as a placeholder.
7. **Model for the agents.** Use ChatCompletionsCompatibleProvider with
   MODEL_BASE_URL=https://integrate.api.nvidia.com/v1, MODEL_NAME=nvidia/nemotron-3-ultra-550b-a55b and
   MODEL_API_KEY from .env. Allow several minutes per response: this endpoint is slow.
8. **Order.** Finish phase 1 and show one full cycle on the small fixture repo before
   starting phase 2. Skip anything optional: the long run must start tonight.
