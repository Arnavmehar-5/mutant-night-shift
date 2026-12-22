import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ShiftLock } from '../src/lock.js';
import { existsSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

describe('lock', () => {
  const testRunsDir = join(process.cwd(), 'test', 'lock-test');
  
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
  
  it('acquires lock when none exists', () => {
    const shiftId = 'test-shift-1';
    const lock = new ShiftLock(testRunsDir, shiftId);
    
    const acquired = lock.acquire();
    
    expect(acquired).toBe(true);
    expect(lock.isHeld()).toBe(true);
  });
  
  it('prevents second acquisition', () => {
    const shiftId = 'test-shift-2';
    const lock1 = new ShiftLock(testRunsDir, shiftId);
    const lock2 = new ShiftLock(testRunsDir, shiftId);
    
    expect(lock1.acquire()).toBe(true);
    expect(lock2.acquire()).toBe(false);
  });
  
  it('releases lock', () => {
    const shiftId = 'test-shift-3';
    const lock = new ShiftLock(testRunsDir, shiftId);
    
    lock.acquire();
    lock.release();
    
    expect(lock.isHeld()).toBe(false);
  });
  
  it('allows new lock after release', () => {
    const shiftId = 'test-shift-4';
    const lock1 = new ShiftLock(testRunsDir, shiftId);
    const lock2 = new ShiftLock(testRunsDir, shiftId);
    
    lock1.acquire();
    lock1.release();
    
    expect(lock2.acquire()).toBe(true);
  });
  
  it('detects stale lock from dead process', () => {
    const shiftId = 'test-shift-5';
    const lock = new ShiftLock(testRunsDir, shiftId);
    
    // Create a fake lock with a non-existent PID
    const lockPath = lock.getLockPath();
    const dir = join(testRunsDir, shiftId);
    mkdirSync(dir, { recursive: true });
    
    writeFileSync(lockPath, JSON.stringify({
      pid: 999999, // Non-existent PID
      shiftId,
      startTime: new Date().toISOString(),
      lastHeartbeat: new Date().toISOString()
    }), 'utf-8');
    
    // Should be able to acquire (stale lock removed)
    const acquired = lock.acquire();
    expect(acquired).toBe(true);
  });
  
  it('updates heartbeat', async () => {
    const shiftId = 'test-shift-6';
    const lock = new ShiftLock(testRunsDir, shiftId);
    
    lock.acquire();
    const lockPath = lock.getLockPath();
    const beforeContent = readFileSync(lockPath, 'utf-8');
    const beforeData = JSON.parse(beforeContent);
    
    // Wait a bit
    await new Promise(r => setTimeout(r, 10));
    
    lock.heartbeat();
    
    const afterContent = readFileSync(lockPath, 'utf-8');
    const afterData = JSON.parse(afterContent);
    
    expect(afterData.lastHeartbeat).not.toBe(beforeData.lastHeartbeat);
  });
});
