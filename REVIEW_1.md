# Review of phase 1: must be fixed before phase 2

`npx tsc --noEmit` reports many errors, and the main requirement is not met yet.

## A. The workflow must really run on Omega (most important)

`src/workflow.ts` creates an AgentWorkflowRunner but never calls it. `src/cycle.ts` calls
plain functions one after another, and `resumeCycle` is a hand-written switch. Replace both
with one Omega workflow. This pattern was run against the installed 1.9.0 package:
the run failed in `verify`, and the resume in a new runner finished without repeating `plant`.

```js
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  agentStep, toolStep, defineWorkflow, inputStep, outputStep, tool } from "@future-agi/omega-core";

const tools = new ToolRegistry();
tools.register(tool({ name: "plant", description: "Plant the bug",
  inputSchema: { proposal: "string" }, execute: async ({ proposal }) => ({ planted: true }) }));
// register one tool per deterministic step

const saboteur = { id: "saboteur", name: "Saboteur", instructions: "...", model: model.id, tools: [] };
const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) });
const runner = new AgentWorkflowRunner({ runtime, agents: [saboteur, inspector],
  durability: "sync", onCheckpoint: (checkpoint) => saveAtomically(checkpoint) });

const { workflow } = defineWorkflow({ id: "cycle", name: "Cycle", steps: [
  inputStep(),
  agentStep("pick", saboteur, { input: "Source file {{input.file}}:\n{{input.source}}" }),
  toolStep("plant", "plant", { arguments: { proposal: "{{nodes.pick.content}}" } }),
  // write_test, verify, review (agentStep with inspector), commit
  outputStep("final", { inputFrom: "nodes.commit.content" }) ] });

await runner.run(workflow, { input });                                       // new cycle
await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint }); // after a crash
```

- An agent step's text is `nodes.<id>.content`. A tool step's result is also `nodes.<id>.content`.
- If a step fails, `run` returns `status: "failed"`; it does not throw.
- When the bug is caught early, later steps must return a "skipped" result, not fail.
- Step results must be plain JSON. Pass paths and IDs, never loggers or managers.
- Delete the hand-written resume switch and the step-by-step calls.

## B. The two agents must be real

- `selectBug` always returns null, so no cycle can do any work. The Saboteur must be a model
  agent. Code chooses a source file, the agent returns JSON, and code validates it: the
  file must be tracked, not a test, and the original text must appear exactly once.
- `review` only checks length. The Inspector must be a model agent that returns
  `{"approve": boolean, "reason": string}` from the test diff. Unreadable output means reject.
- Tests use a scripted or echo model. Production must never fall back to one.

## C. Bugs found by reading the code

1. `getChangedFiles` trims git's output before `slice(3)`, so " M src/a.ts" becomes "rc/a.ts".
   Use `git status --porcelain -z --untracked-files=all` and do not trim.
2. `commit` runs git in the target's main checkout. Run it in the worktree, on the cycle
   branch. The main checkout must never change.
3. The duplicate-commit check reads the wrong branch, and "cycle-1" also matches "cycle-10".
   Use an exact trailer, `Mutant-Cycle: <shiftId>/<cycleId>`, and check the cycle branch.
4. A rerun after a crash fails because the branch and worktree already exist. Reuse them.
5. `write_test` leaves the bug in place while Tirion runs. Restore the original first, and
   tell Tirion to create or edit a test file, not to print the test.
6. `review` marks the bug "committed" before the commit happens.
7. A failed test runner counts as "caught". Report exit codes such as 127 and missing
   modules as "error".
8. `content.replace(a, b)` treats `$` in the replacement specially. Use a function: `() => b`.
9. `copyFileSync` overwrites package.json in the worktree. Link node_modules instead, and
   exclude the link from commits and change checks.
10. `TARGET_TEST_COMMAND.split(' ')` breaks quoted arguments. Accept a JSON array.
11. `$HOME` in TIRION_BIN is not expanded. Handle it.
12. `incrementCycle` runs before the resume check, so an unfinished cycle is never resumed.
13. `.gitignore` ignores `runs/`. The hackathon needs that log committed. Ignore only locks
    and temporary files inside it.
14. Add `"type": "module"` to package.json. The provider option is `baseUrl`, not `baseURL`.
15. Remove `src/status.js`, `applyPatch`, `runGitAsync` and any other unused code.

16. The headless Tirion call must also pass `--deny-tool read_slice`. This model calls that tool
    wrongly and gets stuck. Tell Tirion in the prompt to read files with `cat` or `sed`.

## Done means

- `npx tsc --noEmit` reports no errors and `npm test` passes.
- A test runs one full Omega cycle on the fixture with scripted models and a fake Tirion,
  ending with exactly one commit on the cycle branch and an unchanged main checkout.
- A second test stops after `plant`, resumes in a new runner, and gets one commit.
- Show the real output of these commands. Do not call it finished if any of them fail.
