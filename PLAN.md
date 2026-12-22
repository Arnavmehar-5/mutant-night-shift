<!-- Written by Tirion in plan mode. PLAN_FIXES.md overrides it. -->

## Plan: "Mutant Night Shift" — Omega agent team for overnight weak-test hunting

**Objective.** A Node.js + TypeScript project (Node ≥ 22.18) that runs an Omega workflow overnight against a target repo: plant small bugs, find tests that don't catch them, have Tirion write better tests headlessly, verify, review, and commit to a local branch — with crash-safe resume, a shift supervisor, and a morning report.

**Constraints (from TIRION_PROMPT.md, verified against installed types).**
- Only `@future-agi/omega-*` packages (1.9.0); never `@omega` scope; no cookbook `_shared` helpers; check installed types before using an API (done — see evidence above).
- All commands run as argument arrays via `child_process.spawn` (never shell strings built from model output); paths with spaces must work.
- Never print/log API keys; `.env` gitignored before first commit.
- Never push the target repo; bugs applied only in a separate git worktree.

### Project layout
```
package.json, tsconfig.json, .gitignore, .env.example, LICENSE (MIT), README.md
src/
  config.ts          — .env parsing + validation (TARGET_REPO, TARGET_TEST_COMMAND,
                       MODEL_PROVIDER, MODEL_NAME, API key, SHIFT_HOURS=6.5,
                       CYCLE_GAP_MINUTES, TIRION_TIMEOUT_SECONDS); redaction helper
  log.ts             — UTC-timestamped JSONL step log per shift, append-only
  lock.ts            — single-shift lock file with PID + heartbeat; stale/dead-PID detection
  state.ts           — bug ledger (tried/caught/needs-human, attempt counts), shift end time
                       on disk; atomic writes (temp file + rename)
  git.ts             — worktree create/remove, branch commit, diff inspection; all spawn-based
  runner.ts          — runCommand(argv, {cwd, timeoutMs}) with timeout + kill
  tirion.ts          — headless `tirion --prompt ...` invocation with timeout, never interactive
  workflow.ts        — the Omega AgentWorkflowRunner graph: pick → plant → write_test →
                       verify → review → commit, as agent steps (Saboteur, Inspector) and
                       tool steps (deterministic code: apply bug, run tests, check diffs)
  cycle.ts           — one cycle: checkpoint save before each step (onCheckpoint → temp+rename),
                       idempotency guard (cycle ID in branch before commit), ≤2 attempts/bug
  shift.ts           — loop over cycles until SHIFT_HOURS end time (read from disk), gap between
                       cycles, rate-limit backoff, one failed cycle doesn't end the shift
  supervisor.ts      — restarts worker on crash; end time persisted so restart doesn't reset it
  report.ts          — morning report computed from the real log (bugs tried/caught, gaps found,
                       tests added/rejected, crash resumes)
  status.ts          — `npm run status` reader
scripts/
  plug-test.ts       — kills worker mid-step, restarts, asserts resume + no duplicate commit
test/                — unit tests (vitest): bug validation, lock staleness, atomic state,
                       report-from-log, idempotent commit, resume path (EchoModelProvider)
```

### Implementation steps (smallest working version first, per the prompt)
1. **Scaffold**: package.json (npm start / status / test / plug-test), tsconfig, .gitignore (with `.env`), .env.example, MIT license, install the three `@future-agi` packages + vitest + typescript.
2. **Phase 1 — one full cycle**: config, logging, git worktree helpers, the 6-step workflow with the Saboteur (JSON bug proposal, validated in code, skipped if already tried) and Inspector (rejects trivial/duplicate/brittle) agents; plant in worktree with test timeout; Tirion headless with timeout, rejecting any non-test file change; verify (test passes on original, fails with bug, full suite passes on original); commit to local branch with cycle ID or discard.
3. **Phase 2 — resume**: `onCheckpoint` → atomic disk save before each next step; on restart, `AgentWorkflowRunner.resume` + log `"RESUMED cycle N from step X"`; every step idempotent; cycle-ID check before commit; lock with dead-process detection; ≤2 attempts then "Needs a human"; rate-limit backoff; failed cycle ≠ failed shift.
4. **Phase 3 — long shift**: shift loop with persisted end time, CYCLE_GAP_MINUTES, supervisor restart-on-crash, morning report from the real log, `npm run status`.
5. **Tests + docs**: unit tests (offline, using `EchoModelProvider` and fake repos in temp dirs), plug-test script, README (what the agents do, how to run, AI tools list: Tirion as main builder, Claude for planning/setup help).

### Interfaces & edge cases
- Bug JSON: `{ file, originalText, replacementText, reason }` — validated in code (file exists in worktree, originalText found exactly once, replacement ≠ original); invalid → skip, count attempt.
- Worktree per cycle under `runs/<shift-id>/worktrees/`; removed after cycle; main checkout never touched.
- Tirion call: `spawn("tirion", ["--prompt", prompt, "--mode", "auto", ...])` with `TIRION_TIMEOUT_SECONDS` kill; result rejected if `git status` in the worktree shows any non-test file changed.
- Paths with spaces: every path passed as an argv element; no string interpolation into shells.
- Secrets: keys read from env only, never logged; log lines pass through a redaction filter.
- Resume: checkpoint file per cycle; resume verifies graph hash compatibility (the runner exposes one) and falls back to a fresh cycle if stale.

### Acceptance criteria
- `npm test` passes offline; `npm run status` prints shift state; `npm run plug-test` kills the worker mid-step, restarts, and shows a resume with no duplicate commit.
- A dry-run cycle against a small fixture repo (included in test/) completes: bug planted → caught or test written → verified → committed to a local branch with the cycle ID.
- Morning report numbers match the JSONL log exactly.
- No `@omega`-scoped imports anywhere; no key material in logs.

**Note:** no SonarQube configuration exists in this workspace, so "keep the SonarQube checks passing" is implemented as keeping typecheck + `npm test` green; the README will say so.

Carry out in: Build — this is a single cohesive software project built sequentially in one workspace; the phases depend on each other and don't parallelize across independent files.
