Create a Node.js + TypeScript project (Node 22.18 or newer) for an Omega agent team
called "Mutant Night Shift". It finds weak tests in a target repo overnight and
writes better ones. Plan first, show me the plan, then build.

## Packages
- Install @future-agi/omega-core, @future-agi/omega-sdk and @future-agi/omega-memory.
- Never install anything from the @omega scope. Omega's cookbook imports "@omega/core";
  use "@future-agi/omega-core" instead. Check the installed package's types before
  using an API, and do not rely on the cookbook's _shared helper files.
- Reference: github.com/future-agi/omega, examples/cookbook/39-crash-safe-workflow and
  examples/cookbook/41-nightly-scheduled-agent.

## One cycle = one Omega workflow
1. pick: the Saboteur agent picks a function and proposes one small bug as JSON
   (file, exact original text, replacement text, reason). Validate it in code.
   Skip bugs that were already tried.
2. plant: apply the bug in a separate git worktree, never the main checkout, and run
   the tests with a timeout. If they fail, log "caught" and end the cycle.
3. write_test: remove the bug, then call Tirion headless (tirion --prompt ...) to write
   one test for the gap. Set a timeout. It must never wait for a person.
   Reject the result if any non-test file changed.
4. verify: the new test must pass on the original code and fail with the bug planted.
   The whole test suite must also pass on the original code.
5. review: the Inspector agent rejects trivial, duplicate or brittle tests.
6. commit: commit to a local branch of the target with the cycle ID in the message,
   or discard. Never push the target repo.

## Reliability
- Save each checkpoint to disk (temp file, then rename) before the next step starts.
- On restart, continue with AgentWorkflowRunner.resume and log
  "RESUMED cycle N from step X".
- Every step must be safe to run twice. Before committing, look for the cycle ID.
- Allow one running shift at a time, using a lock that detects a dead process.
- At most 2 attempts per bug, then list it under "Needs a human".
- Back off and retry on rate limits. One failed cycle must not end the shift.
- Add a supervisor that restarts the worker if it crashes. The shift's end time is
  saved to disk, so a restart does not reset it.
- Handle file paths that contain spaces. Run commands with argument arrays, not
  shell strings built from model output.

## Settings (.env, with a documented .env.example)
TARGET_REPO, TARGET_TEST_COMMAND, model provider, model name and API key,
SHIFT_HOURS (default 6.5), CYCLE_GAP_MINUTES, TIRION_TIMEOUT_SECONDS.
Never print or log keys. Put .env in .gitignore before the first commit.

## Output
- runs/<shift-id>/: a UTC timestamped log of every step, and a morning report with
  bugs tried, bugs caught, gaps found, tests added, tests rejected and crash resumes.
  Every number must come from the real log.
- Commands: npm start, npm run status, npm test, and npm run plug-test, which kills
  the worker mid-step, restarts it, and checks for a resume with no duplicate commit.
- Unit tests, an MIT license, and a README covering what the agents do, how to run them
  and a list of every AI tool used: Tirion as the main builder, plus Claude for planning
  and setup help.

Build the smallest working version first: one full cycle, then resume, then the long
shift. Keep the SonarQube checks passing.
