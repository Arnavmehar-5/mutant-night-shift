import { spawn } from 'child_process';

export interface RunResult {
  success: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
}

export interface RunOptions {
  cwd: string;
  timeoutMs: number;
  env?: Record<string, string>;
}

export function runCommand(
  argv: string[],
  options: RunOptions
): Promise<RunResult> {
  return new Promise((resolve) => {
    const { cwd, timeoutMs, env } = options;
    
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    
    child.stdout?.on('data', (data) => {
      stdout += data.toString();
    });
    
    child.stderr?.on('data', (data) => {
      stderr += data.toString();
    });
    
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    
    child.on('close', (code) => {
      clearTimeout(timeoutHandle);
      resolve({
        success: code === 0 && !timedOut,
        stdout,
        stderr,
        code,
        timedOut
      });
    });
    
    child.on('error', (err) => {
      clearTimeout(timeoutHandle);
      resolve({
        success: false,
        stdout,
        stderr: err.message,
        code: null,
        timedOut: false
      });
    });
  });
}