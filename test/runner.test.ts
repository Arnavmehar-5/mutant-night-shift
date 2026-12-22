import { describe, it, expect } from 'vitest';
import { runCommand } from '../src/runner.js';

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
});