import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadConfig, redactSecrets } from '../src/config.js';
import { mkdtempSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';

describe('config', () => {
  const originalEnv = { ...process.env };
  let tempFolder: string;
  let cwdSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env = { ...originalEnv };
    tempFolder = mkdtempSync(join(tmpdir(), 'config-test-'));
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tempFolder);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    rmSync(tempFolder, { recursive: true, force: true });
    process.env = originalEnv;
  });

  it('loads config from environment variables', () => {
    process.env.TARGET_REPO = '/test/repo';
    process.env.TARGET_TEST_COMMAND = '["npm","test"]';
    process.env.MODEL_BASE_URL = 'https://api.example.com';
    process.env.MODEL_NAME = 'test-model';
    process.env.MODEL_API_KEY = 'test-key';
    process.env.SHIFT_HOURS = '4.0';
    process.env.CYCLE_GAP_MINUTES = '10';
    process.env.TIRION_TIMEOUT_SECONDS = '600';
    process.env.TIRION_BIN = '/custom/tirion';
    process.env.WORKTREE_BASE_DIR = '/custom/worktrees';

    const config = loadConfig();

    expect(config.targetRepo).toBe('/test/repo');
    expect(config.targetTestCommand).toEqual(['npm', 'test']);
    expect(config.modelBaseUrl).toBe('https://api.example.com');
    expect(config.modelName).toBe('test-model');
    expect(config.modelApiKey).toBe('test-key');
    expect(config.shiftHours).toBe(4.0);
    expect(config.cycleGapMinutes).toBe(10);
    expect(config.tirionTimeoutSeconds).toBe(600);
    expect(config.tirionBin).toBe('/custom/tirion');
    expect(config.worktreeBaseDir).toBe('/custom/worktrees');
  });

  it('uses defaults for optional values', () => {
    process.env.TARGET_REPO = '/test/repo';
    process.env.TARGET_TEST_COMMAND = '["npm","test"]';
    process.env.MODEL_BASE_URL = 'https://api.example.com';
    process.env.MODEL_NAME = 'test-model';
    process.env.MODEL_API_KEY = 'test-key';

    const config = loadConfig();

    expect(config.shiftHours).toBe(6.5);
    expect(config.cycleGapMinutes).toBe(5);
    expect(config.tirionTimeoutSeconds).toBe(300);
    expect(config.tirionBin).toMatch(/\.local\/bin\/tirion$/);
    expect(resolve(config.worktreeBaseDir)).toContain(resolve('mutant-night-shift-worktrees'));
  });

  it('throws on missing required variables', () => {
    process.env.TARGET_REPO = '/test/repo';

    expect(() => loadConfig()).toThrow('Missing required environment variable: TARGET_TEST_COMMAND');
  });

  it('parses JSON array string for TARGET_TEST_COMMAND', () => {
    process.env.TARGET_REPO = '/test/repo';
    process.env.TARGET_TEST_COMMAND = '["node","--test"]';
    process.env.MODEL_BASE_URL = 'https://api.example.com';
    process.env.MODEL_NAME = 'test-model';
    process.env.MODEL_API_KEY = 'test-key';

    const config = loadConfig();

    expect(config.targetTestCommand).toEqual(['node', '--test']);
  });

  it('redacts secrets from text', () => {
    const config = {
      targetRepo: '/test',
      targetTestCommand: ['npm', 'test'],
      modelBaseUrl: 'https://api.example.com',
      modelName: 'test-model',
      modelApiKey: 'secret-key-123',
      shiftHours: 6.5,
      cycleGapMinutes: 5,
      tirionTimeoutSeconds: 300,
      tirionBin: '/home/user/.local/bin/tirion',
      worktreeBaseDir: '/tmp/worktrees'
    };

    const text = 'Using key secret-key-123 and binary /home/user/.local/bin/tirion';
    const redacted = redactSecrets(text, config);

    expect(redacted).toBe('Using key [REDACTED] and binary [TIRION_BIN]');
  });
});