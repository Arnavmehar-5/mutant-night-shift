import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { StateManager, BugRecord, ShiftState } from '../src/state.js';
import { existsSync, rmSync, readFileSync } from 'fs';
import { join } from 'path';

describe('state', () => {
  const testRunsDir = join(process.cwd(), 'test', 'state-test');
  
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
  
  it('creates initial state', () => {
    const shiftId = 'test-shift-1';
    const stateManager = new StateManager(testRunsDir, shiftId);
    
    const state = stateManager.createInitial(shiftId, 6.5);
    
    expect(state.shiftId).toBe(shiftId);
    expect(state.currentCycle).toBe(0);
    expect(state.bugs).toEqual([]);
    expect(state.endTime).toBeDefined();
    expect(new Date(state.endTime).getTime()).toBeGreaterThan(Date.now());
  });
  
  it('saves and loads state atomically', () => {
    const shiftId = 'test-shift-2';
    const stateManager = new StateManager(testRunsDir, shiftId);
    
    const state = stateManager.createInitial(shiftId, 6.5);
    stateManager.save(state);
    
    const loaded = stateManager.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.shiftId).toBe(shiftId);
    expect(loaded!.currentCycle).toBe(0);
  });
  
  it('adds bugs', () => {
    const shiftId = 'test-shift-3';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    const bug = stateManager.addBug({
      file: 'src/math.ts',
      originalText: 'return a + b;',
      replacementText: 'return a - b;',
      reason: 'Test bug',
      attempts: 0,
      status: 'pending',
      cycleId: 1
    });
    
    expect(bug.id).toBeDefined();
    expect(bug.file).toBe('src/math.ts');
    expect(bug.status).toBe('pending');
    expect(bug.attempts).toBe(0);
    
    const state = stateManager.load()!;
    expect(state.bugs.length).toBe(1);
    expect(state.bugs[0].id).toBe(bug.id);
  });
  
  it('updates bug status', () => {
    const shiftId = 'test-shift-4';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    const bug = stateManager.addBug({
      file: 'src/math.ts',
      originalText: 'return a + b;',
      replacementText: 'return a - b;',
      reason: 'Test bug',
      attempts: 0,
      status: 'pending',
      cycleId: 1
    });
    
    const updated = stateManager.updateBug(bug.id, { status: 'caught', attempts: 1 });
    
    expect(updated).not.toBeNull();
    expect(updated!.status).toBe('caught');
    expect(updated!.attempts).toBe(1);
  });
  
  it('detects duplicate bugs', () => {
    const shiftId = 'test-shift-5';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    stateManager.addBug({
      file: 'src/math.ts',
      originalText: 'return a + b;',
      replacementText: 'return a - b;',
      reason: 'Test bug',
      attempts: 0,
      status: 'pending',
      cycleId: 1
    });
    
    const hasBeenTried = stateManager.hasBugBeenTried('src/math.ts', 'return a + b;');
    expect(hasBeenTried).toBe(true);
    
    const notTried = stateManager.hasBugBeenTried('src/math.ts', 'return a * b;');
    expect(notTried).toBe(false);
  });
  
  it('increments cycle', () => {
    const shiftId = 'test-shift-6';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    expect(stateManager.getCurrentCycle()).toBe(0);
    expect(stateManager.incrementCycle()).toBe(1);
    expect(stateManager.incrementCycle()).toBe(2);
    expect(stateManager.getCurrentCycle()).toBe(2);
  });
  
  it('manages checkpoints', () => {
    const shiftId = 'test-shift-7';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    expect(stateManager.getCheckpoint()).toBeNull();
    
    stateManager.setCheckpoint(1, 'plant', { bugId: 'bug-1', worktreePath: '/tmp/wt' });
    
    const checkpoint = stateManager.getCheckpoint();
    expect(checkpoint).not.toBeNull();
    expect(checkpoint!.cycleId).toBe(1);
    expect(checkpoint!.step).toBe('plant');
    expect(checkpoint!.data.bugId).toBe('bug-1');
    
    stateManager.clearCheckpoint();
    expect(stateManager.getCheckpoint()).toBeNull();
  });
  
  it('tracks shift end time', async () => {
    const shiftId = 'test-shift-8';
    const stateManager = new StateManager(testRunsDir, shiftId);
    // Very short shift: 0.000001 hours = 3.6ms
    stateManager.createInitial(shiftId, 0.000001);
    
    expect(stateManager.isShiftEnded()).toBe(false);
    
    // Wait for shift to end
    await new Promise(r => setTimeout(r, 10));
    
    expect(stateManager.isShiftEnded()).toBe(true);
  });
  
  it('gets bugs by status', () => {
    const shiftId = 'test-shift-9';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    stateManager.addBug({
      file: 'src/a.ts', originalText: 'a', replacementText: 'b', reason: 'r',
      attempts: 0, status: 'pending', cycleId: 1
    });
    stateManager.addBug({
      file: 'src/b.ts', originalText: 'a', replacementText: 'b', reason: 'r',
      attempts: 0, status: 'caught', cycleId: 1
    });
    stateManager.addBug({
      file: 'src/c.ts', originalText: 'a', replacementText: 'b', reason: 'r',
      attempts: 0, status: 'caught', cycleId: 2
    });
    
    const pending = stateManager.getBugsByStatus('pending');
    const caught = stateManager.getBugsByStatus('caught');
    
    expect(pending.length).toBe(1);
    expect(caught.length).toBe(2);
  });
});
