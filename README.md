# Mutant Night Shift

*Built for Night Shift Hackathon 2026 by WeMakeDevs.*

A crew that works overnight to find weak tests. It plants one small bug in a copy of a project; if the project's tests still pass, the tests have a gap; a new test is written, proven, reviewed and committed to its own local branch.

## The crew

- **Scout** (Omega agent, optional): reads the project's SonarQube Cloud results and picks the file to work on.
- **Saboteur** (Omega agent): picks the bug to plant.
- **Tirion** (coding agent, run headless): writes the test that catches the bug.
- **Inspector** (Omega agent): accepts or rejects the test.
- Plain code handles the planting, checking and committing, so no agent can approve its own work.

## One cycle

| Step | Action |
|------|--------|
| read_sonar, scout, choose | Only with `SONAR_PROJECT` set: code reads SonarQube, the Scout picks the file, code checks the choice |
| pick | Saboteur chooses a mutation |
| plant | Code applies the bug to the worktree copy |
| write_test | Tirion writes a test that fails on the bug |
| verify | Test passes on clean code, fails on the bug |
| review | Inspector accepts or rejects the test |
| commit | Accepted test is committed to a local branch |

## How a cycle works

```mermaid
flowchart TD
    A[Worker starts a cycle] --> B{SONAR_PROJECT set?}
    B -->|yes| C[Scout reads SonarQube and picks a file]
    B -->|no| D[Next file in order]
    C --> E[Saboteur proposes a bug]
    D --> E
    E --> F[Code plants the bug in a worktree copy and runs the tests]
    F -->|tests fail| G[Bug already caught]
    F -->|tests pass| H[Tirion writes a new test on the correct code]
    H --> I[Code checks: passes on correct code, fails with the bug]
    I -->|not proven| J[Test thrown away]
    I -->|proven| K[Inspector reviews the test]
    K -->|rejected| J
    K -->|approved| L[Test committed to a local branch]
    G --> M[Result recorded, next cycle]
    J --> M
    L --> M
```

The supervisor runs beside this and starts a new worker if the old one crashes. When the shift ends, the worker writes the morning report.

## Safety

- Work runs in a git worktree copy; the target's main checkout is never changed.
- Tirion may change only test files.
- Nothing is pushed to any remote.
- Network is off for Tirion's commands.
- The API key is redacted from messages.

## SonarQube

- Set `SONAR_PROJECT` to a public project key on SonarQube Cloud. No token is needed; the crew only reads.
- The Scout sees the quality gate, and for each file its cognitive complexity, bugs, vulnerabilities, code smells, open issues and how often the crew already tried it.
- Its choice and reason are written to `shift.log`.
- If SonarQube cannot be reached, the crew goes through the files in order and the log says so.
- This repository is analysed by SonarQube Cloud too: [project page](https://sonarcloud.io/project/overview?id=Shashanka25_mutant-night-shift).

## Surviving a crash

- Omega saves a checkpoint after each step to `runs/SHIFT/checkpoint.json`.
- The supervisor restarts the worker; the cycle resumes at the saved step.
- A commit trailer `Mutant-Cycle: SHIFT/CYCLE` prevents a second commit.

## Run it

Requirements: Node.js 22.18+, Git, and Tirion installed and signed in or with its own model.

```bash
npm install
npm run build
cp .env.example .env
```

Fill in `.env`, then start the shift:

```bash
npm start
```

In a second terminal, as needed:

```bash
npm run status
npm run report
npm run plug-test
```

## What each file does

| File | Job |
|---|---|
| `src/index.ts` | Commands: worker, supervise, status, report, plug-test |
| `src/config.ts` | Reads the settings and hides the API key in messages |
| `src/supervisor.ts` | Starts the worker and restarts it after a crash |
| `src/worker.ts` | Runs cycles one after another until the shift ends |
| `src/cycle.ts` | Prepares one cycle, saves and resumes checkpoints, records the result |
| `src/workflow.ts` | The Omega workflow: the order of agents and steps |
| `src/agents.ts` | The Scout, Saboteur and Inspector and their instructions |
| `src/pick-source.ts` | Lists the source files and picks the next one in order |
| `src/steps/read-sonar.ts` | Reads the SonarQube Cloud results |
| `src/steps/choose.ts` | Checks the Scout's choice, or uses the normal order |
| `src/steps/plant.ts` | Creates the worktree, plants the bug and runs the existing tests |
| `src/steps/write-test.ts` | Runs Tirion and refuses changes to files that are not tests |
| `src/steps/verify.ts` | Proves the test: passes on the correct code, fails with the bug |
| `src/steps/commit.ts` | Reads the Inspector's decision and commits an approved test |
| `src/steps/types.ts` | Shared types and the test runner helper |
| `src/git.ts` | Git commands and worktree cleanup |
| `src/runner.ts` | Runs a command with a time limit |
| `src/state.ts` | Saves results and the bugs already tried |
| `src/log.ts` | Writes the timestamped log |
| `src/report.ts` | Builds the morning report |
| `src/status.ts` | Shows how the current shift is going |
| `src/lock.ts` | Stops two workers from running the same shift |
| `src/plug-test.ts` | The pull-the-plug test |

## Logs

- `runs/SHIFT/shift.log` — one timestamped JSON line per event.
- `runs/SHIFT/state.json` — current cycle state.
- `runs/SHIFT/morning-report.txt` — summary for the morning.
- `runs/supervisor.log` — supervisor events.

## Results of the 6.5-hour run

The run went from 11:58 AM to 6:28 PM IST on 23 December 2026, on a copy of [validator.js](https://github.com/validatorjs/validator.js). It ran in the daytime, and nobody stepped in while it ran. These numbers come from its log.

| Result | Cycles |
| --- | --- |
| Existing tests caught the bug | 26 |
| New test proven, approved and committed to a local branch | 11 |
| New test failed its proof, or was not written in time, so nothing was committed | 3 |
| The Saboteur's bug could not be used | 2 |
| The AI model's call failed; the crew recorded it and went on | 3 |
| **Total** | **45** |

- The existing tests missed 14 of the 40 usable bugs. The crew wrote a proven test for 11 of those 14.
- The worker did not crash or restart during this run.
- Logs: [shift.log](runs/2026-12-23T06-28-24/shift.log), [morning-report.txt](runs/2026-12-23T06-28-24/morning-report.txt) and [supervisor.log](runs/supervisor.log).

## Short run with SonarQube

The Scout was added after the 6.5-hour run had started, so that run did not use it. A separate run of 53 minutes on 23 December 2026 did, with this repository as the target. Its log is in `runs-with-sonarqube/`.

- 9 bugs planted, each in a file the Scout chose from SonarQube's results. The existing tests missed all 9.
- 4 new tests were proven, approved and committed on local branches.
- 5 tests did not catch their bug, so the crew threw them away.

An earlier attempt was stopped after its first 3 cycles ended with errors: the crew's own settings leaked into the target's tests. The test command now removes them.

## How it was built

Tirion was the main builder and wrote the program in `src`. Claude (Claude Code) was also used: it planned the work, wrote the briefs and reviews in this repository, wrote the end-to-end test `test/e2e.test.ts`, reviewed the code and made small corrections. Model used by Tirion and by the agents: NVIDIA Nemotron 3 Ultra on NVIDIA's free endpoint.

## License

MIT
