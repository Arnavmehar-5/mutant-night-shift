import { mkdirSync, appendFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { spawn, ChildProcess } from 'child_process';

const WORKER_SCRIPT = fileURLToPath(new URL('./index.js', import.meta.url));
const MAX_CRASHES = 10;
const CRASH_RESET_MS = 10 * 60 * 1000;
const RESTART_DELAY_MS = 5000;

interface ExitInfo {
  code: number | null;
  signal: string | null;
}

interface LogEntry {
  timestamp: string;
  event: string;
  pid?: number;
  code?: number | null;
  signal?: string | null;
  restart?: number;
}

let stopping = false;

function setupSignalHandlers(): void {
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
}

function handleSignal(signal: NodeJS.Signals): void {
  stopping = true;
  if (currentChild) {
    currentChild.kill(signal);
  }
}

let currentChild: ChildProcess | null = null;

function spawnWorker(): ChildProcess {
  const child = spawn(process.execPath, [WORKER_SCRIPT], { stdio: 'inherit' });
  currentChild = child;
  return child;
}

function logWorkerStarted(logPath: string, pid: number): void {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    event: 'worker-started',
    pid,
  };
  appendFileSync(logPath, JSON.stringify(entry) + '\n');
  console.log(`Worker started with pid ${pid}`);
}

function waitForExit(child: ChildProcess): Promise<ExitInfo> {
  return new Promise((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
}

function logWorkerCrashed(logPath: string, exitInfo: ExitInfo, crashCount: number): void {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    event: 'worker-crashed',
    code: exitInfo.code,
    signal: exitInfo.signal,
    restart: crashCount,
  };
  appendFileSync(logPath, JSON.stringify(entry) + '\n');
  console.log(`Worker crashed: code=${exitInfo.code}, signal=${exitInfo.signal}, restart=${crashCount}`);
}

function shouldExitOnCleanShutdown(exitInfo: ExitInfo): boolean {
  return stopping && (exitInfo.signal === 'SIGINT' || exitInfo.signal === 'SIGTERM');
}

function shouldResetCrashCount(childStartTime: number): boolean {
  return Date.now() - childStartTime > CRASH_RESET_MS;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runSupervisor(runsDir: string): Promise<number> {
  mkdirSync(runsDir, { recursive: true });
  const logPath = join(runsDir, 'supervisor.log');

  setupSignalHandlers();

  let crashCount = 0;

  while (true) {
    const childStartTime = Date.now();
    const child = spawnWorker();
    logWorkerStarted(logPath, child.pid!);

    const exitInfo = await waitForExit(child);
    currentChild = null;

    if (exitInfo.code === 0) {
      return 0;
    }

    if (shouldExitOnCleanShutdown(exitInfo)) {
      return 1;
    }

    if (shouldResetCrashCount(childStartTime)) {
      crashCount = 0;
    }
    crashCount++;

    logWorkerCrashed(logPath, exitInfo, crashCount);

    if (crashCount >= MAX_CRASHES) {
      return 1;
    }

    await delay(RESTART_DELAY_MS);

    if (stopping) {
      return 1;
    }
  }
}