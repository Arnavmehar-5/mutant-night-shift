# Mutant Night Shift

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

- Node 22.18+, Tirion installed and signed in or with its own model.
- `npm install`
- `npm run build`
- Copy `.env.example` to `.env` and fill it in.
- `npm start`
- `npm run status`
- `npm run report`
- `npm run plug-test` in a second terminal.

## Logs

- `runs/SHIFT/shift.log` — one timestamped JSON line per event.
- `runs/SHIFT/state.json` — current cycle state.
- `runs/SHIFT/morning-report.txt` — summary for the morning.
- `runs/supervisor.log` — supervisor events.

## Results of the overnight run

To be filled in after the run, from the real log.

## Short run with SonarQube

The Scout was added after the 6-hour run had started, so that run did not use it. A separate run of 53 minutes on 23 December 2026 did, with this repository as the target. Its log is in `runs-with-sonarqube/`.

- 9 bugs planted, each in a file the Scout chose from SonarQube's results. The existing tests missed all 9.
- 4 new tests were proven, approved and committed on local branches.
- 5 tests did not catch their bug, so the crew threw them away.

An earlier attempt was stopped after its first 3 cycles ended with errors: the crew's own settings leaked into the target's tests. The test command now removes them.

## How it was built

Tirion was the main builder and wrote the program in `src`. Claude (Claude Code) was also used: it planned the work, wrote the briefs and reviews in this repository, wrote the end-to-end test `test/e2e.test.ts`, reviewed the code and made small corrections. Model used by Tirion and by the agents: NVIDIA Nemotron 3 Ultra on NVIDIA's free endpoint.

## License

MIT