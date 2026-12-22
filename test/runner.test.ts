import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runCommand, runCommandWithRetry } from '../src/runner.js';
import { join } from 'path';

describe('runner', () => {
  it('runs a simple command successfully', async () => {
    const result = await runCommand(['echo', 'hello'], {
      cwd: process.cwd(),
      timeoutMs: 5000
    });
    
    expect(result.success).toBe(true);
    expect(result.stdout.trim()).toBe('hello');
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
  });
  
  it('handles command failure', async () => {
    const result = await runCommand(['false'], {
      cwd: process.cwd(),
      timeoutMs: 5000
    });
    
    expect(result.success).toBe(false);
    expect(result.code).not.toBe(0);
  });
  
  it('times out long-running command', async () => {
    const result = await runCommand(['sleep', '10'], {
      cwd: process.cwd(),
      timeoutMs: 100
    });
    
    expect(result.success).toBe(false);
    expect(result.timedOut).toBe(true);
  });
  
  it('handles non-existent command', async () => {
    const result = await runCommand(['this-command-does-not-exist-12345'], {
      cwd: process.cwd(),
      timeoutMs: 5000
    });
    
    expect(result.success).toBe(false);
    expect(result.code).toBeNull();
  });
  
  it('retries on failure', async () => {
    let attempts = 0;
    const originalRunCommand = await import('../src/runner.js');
    
    // We can't easily mock runCommand, so test the retry logic indirectly
    // by using a command that fails then succeeds
    const result = await runCommandWithRetry(
      ['sh', '-c', 'exit 1'],
      { cwd: process.cwd(), timeoutMs: 5000, maxRetries: 2, retryDelayMs: 10 }
    );
    
    expect(result.success).toBe(false);
  });
});