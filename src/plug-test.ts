import { readFileSync } from 'fs';
import { join } from 'path';
import { latestShiftId } from './report.js';
import { runGit } from './git.js';

interface Checkpoint {
  nextNodeIds: string[];
  state: { input: { cycleId: number } };
}

interface Bug {
  cycleId: number;
  status: string;
  reason: string;
}

function say(text: string): void {
  console.log(new Date().toISOString() + ' ' + text);
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function waitFor<T>(check: () => T | null, timeoutMs: number): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = check();
    if (result !== null) return result;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return null;
}

async function waitForCheckpoint(dir: string): Promise<Checkpoint | null> {
  return waitFor(() => {
    const c = readJson<Checkpoint>(join(dir, 'checkpoint.json'));
    return c?.nextNodeIds[0] === 'write_test' ? c : null;
  }, 30 * 60 * 1000);
}

async function killWorker(dir: string, cycleId: number): Promise<number | null> {
  await new Promise(resolve => setTimeout(resolve, 2000));
  const before = readText(join(dir, 'shift.log')).length;
  const lock = readJson<{ pid: number }>(join(dir, 'lock.json'));
  if (!lock?.pid) {
    say('FAIL: lock.json missing pid');
    return null;
  }
  say('Killing worker ' + lock.pid + ' with SIGKILL during write_test of cycle ' + cycleId);
  process.kill(lock.pid, 'SIGKILL');
  return before;
}

async function waitForResume(dir: string, before: number, cycleId: number): Promise<string | null> {
  const text = 'RESUMED cycle ' + cycleId + ' from step write_test';
  return waitFor(() => {
    const log = readText(join(dir, 'shift.log')).slice(before);
    const lines = log.split('\n');
    const found = lines.find(l => l.includes(text));
    return found ?? null;
  }, 2 * 60 * 1000);
}

async function waitForBug(dir: string, cycleId: number): Promise<Bug | null> {
  return waitFor(() => {
    const state = readJson<{ bugs: Bug[] }>(join(dir, 'state.json'));
    return state?.bugs.find(b => b.cycleId === cycleId) ?? null;
  }, 30 * 60 * 1000);
}

function countCommits(targetRepo: string, shiftId: string, cycleId: number): number {
  const output = runGit(['log', '--all', '--format=%B'], targetRepo).stdout;
  const needle = 'Mutant-Cycle: ' + shiftId + '/' + cycleId;
  return output.split('\n').filter(line => line === needle).length;
}

async function evaluateResult(
  dir: string,
  targetRepo: string,
  shiftId: string,
  cycleId: number,
  bug: Bug
): Promise<number> {
  const state = readJson<{ bugs: Bug[] }>(join(dir, 'state.json'));
  const records = state?.bugs.filter(b => b.cycleId === cycleId).length ?? 0;
  const commits = countCommits(targetRepo, shiftId, cycleId);
  const wanted = bug.status === 'committed' ? 1 : 0;
  const ok = records === 1 && commits === wanted;
  say((ok ? 'PASS' : 'FAIL') + ': ' + records + ' record and ' + commits + ' commit for the interrupted cycle');
  return ok ? 0 : 1;
}

export async function runPlugTest(runsDir: string, targetRepo: string): Promise<number> {
  const shiftId = latestShiftId(runsDir);
  if (!shiftId) {
    say('No shift found');
    return 1;
  }
  const dir = join(runsDir, shiftId);

  const checkpoint = await waitForCheckpoint(dir);
  if (!checkpoint) {
    say('FAIL: checkpoint not reached');
    return 1;
  }
  const cycleId = checkpoint.state.input.cycleId;

  const before = await killWorker(dir, cycleId);
  if (before === null) return 1;

  const line = await waitForResume(dir, before, cycleId);
  if (!line) {
    say('FAIL: resume not detected');
    return 1;
  }
  say(line);

  const bug = await waitForBug(dir, cycleId);
  if (!bug) {
    say('FAIL: bug not recorded');
    return 1;
  }
  say('Cycle ' + cycleId + ' ended: ' + bug.status + ', ' + bug.reason);

  return evaluateResult(dir, targetRepo, shiftId, cycleId, bug);
}