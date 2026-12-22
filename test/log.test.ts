import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ShiftLogger, generateShiftId, LogEntry } from '../src/log.js';
import { readFileSync, existsSync, rmSync } from 'fs';
import { join } from 'path';

describe('log', () => {
  const testRunsDir = join(process.cwd(), 'test', 'log-test');
  
  beforeEach(() => {
    if (existsSync(testRunsDir)) {
      rmSync(testRunsDir, { recursive: true });
    }
  });
  
  afterEach(() => {
    if (existsSync(testRunsDir)) {
      rmSync(testRunsDir, { recursive: true });
    }
  });
  
  it('generates unique shift IDs', async () => {
    const id1 = generateShiftId();
    // Wait a bit to ensure different timestamps (at least 1 second)
    await new Promise(r => setTimeout(r, 1100));
    const id2 = generateShiftId();
    
    expect(id1).not.toBe(id2);
    expect(id1).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}/);
  });
  
  it('creates log file and writes entries', () => {
    const shiftId = '2024-01-01T00-00-00';
    const logger = new ShiftLogger(testRunsDir, shiftId);
    
    logger.startStep(1, 'test', 'Starting test');
    logger.success(1, 'test', 'Test succeeded');
    logger.failure(1, 'test', 'Test failed');
    logger.skip(1, 'test', 'Test skipped');
    logger.resume(1, 'test', 'Test resumed');
    
    const logPath = logger.getLogPath();
    expect(existsSync(logPath)).toBe(true);
    
    const content = readFileSync(logPath, 'utf-8');
    const lines = content.trim().split('\n');
    
    expect(lines.length).toBe(5);
    
    const entries: LogEntry[] = lines.map(l => JSON.parse(l));
    expect(entries[0].status).toBe('start');
    expect(entries[1].status).toBe('success');
    expect(entries[2].status).toBe('failure');
    expect(entries[3].status).toBe('skip');
    expect(entries[4].status).toBe('resume');
    
    for (const entry of entries) {
      expect(entry.shiftId).toBe(shiftId);
      expect(entry.cycleId).toBe(1);
      expect(entry.timestamp).toBeDefined();
    }
  });
  
  it('includes data in log entries', () => {
    const shiftId = '2024-01-01T00-00-00';
    const logger = new ShiftLogger(testRunsDir, shiftId);
    
    logger.success(1, 'test', 'Test with data', { bugId: 'bug-123', file: 'test.ts' });
    
    const logPath = logger.getLogPath();
    const content = readFileSync(logPath, 'utf-8');
    const entry = JSON.parse(content.trim()) as LogEntry;
    
    expect(entry.data).toEqual({ bugId: 'bug-123', file: 'test.ts' });
  });
});
