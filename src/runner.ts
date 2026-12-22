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

export async function runCommandWithRetry(
  argv: string[],
  options: RunOptions & { maxRetries?: number; retryDelayMs?: number }
): Promise<RunResult> {
  const { maxRetries = 3, retryDelayMs = 1000, ...runOptions } = options;
  
  let lastResult: RunResult | null = null;
  
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    lastResult = await runCommand(argv, runOptions);
    
    if (lastResult.success) {
      return lastResult;
    }
    
    // Don't retry on timeout
    if (lastResult.timedOut) {
      return lastResult;
    }
    
    // Wait before retry
    if (attempt < maxRetries) {
      await new Promise(r => setTimeout(r, retryDelayMs * (attempt + 1)));
    }
  }
  
  return lastResult!;
}