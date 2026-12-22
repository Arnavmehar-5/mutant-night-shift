import { mkdirSync, appendFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

export async function runSupervisor(runsDir: string): Promise<number> {
  mkdirSync(runsDir, { recursive: true });
  const logPath = join(runsDir, 'supervisor.log');
  let crashCount = 0;
  let lastStart = Date.now();
  let shuttingDown = false;

  process.on('SIGINT', () => { shuttingDown = true; });
  process.on('SIGTERM', () => { shuttingDown = true; });

  while (true) {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./index.js', import.meta.url))], { stdio: 'inherit' });
    appendFileSync(logPath, JSON.stringify({ timestamp: new Date().toISOString(), event: 'worker-started', pid: child.pid }) + '\n');
    console.log(`Worker started with pid ${child.pid}`);

    const exitInfo = await new Promise<{ code: number | null; signal: string | null }>((resolve) => {
      child.on('close', (code, signal) => resolve({ code, signal }));
    });

    if (exitInfo.code === 0) {
      return 0;
    }

    if (shuttingDown && (exitInfo.signal === 'SIGINT' || exitInfo.signal === 'SIGTERM')) {
      return 1;
    }

    const now = Date.now();
    if (now - lastStart > 10 * 60 * 1000) {
      crashCount = 0;
    }
    lastStart = now;
    crashCount++;

    const crashEntry = { timestamp: new Date().toISOString(), event: 'worker-crashed', code: exitInfo.code, signal: exitInfo.signal, restart: crashCount };
    appendFileSync(logPath, JSON.stringify(crashEntry) + '\n');
    console.log(`Worker crashed: code=${exitInfo.code}, signal=${exitInfo.signal}, restart=${crashCount}`);

    if (crashCount >= 10) {
      return 1;
    }

    await new Promise(r => setTimeout(r, 5000));
  }
}