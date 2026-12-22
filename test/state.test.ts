import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { StateManager, BugRecord, ShiftState, StepResult } from '../src/state.js';
import { existsSync, rmSync } from 'fs';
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
  
  it('records and checks results', () => {
    const shiftId = 'test-shift-7';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    const stepResult: StepResult = {
      next: true,
      outcome: 'success',
      message: 'All good',
      bug: null,
      testFiles: ['test/a.ts'],
      diff: ''
    };
    
    stateManager.recordResult(1, 'src/math.ts', stepResult);
    
    expect(stateManager.hasResult(1)).toBe(true);
    expect(stateManager.hasResult(2)).toBe(false);
  });
  
  it('stores message as reason when bug is null', () => {
    const shiftId = 'test-shift-8';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    const stepResult: StepResult = {
      next: false,
      outcome: 'failed',
      message: 'Test failed',
      bug: null,
      testFiles: [],
      diff: ''
    };
    
    stateManager.recordResult(1, 'src/math.ts', stepResult);
    
    const result = stateManager.getResult(1);
    expect(result).not.toBeNull();
    expect(result!.bug).toBeNull();
    expect(result!.message).toBe('Test failed');
  });
  
  it('triedFor returns a => b format', () => {
    const shiftId = 'test-shift-9';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    stateManager.addBug({
      file: 'src/math.ts',
      originalText: 'a',
      replacementText: 'b',
      reason: 'Test',
      attempts: 0,
      status: 'pending',
      cycleId: 1
    });
    
    const tried = stateManager.triedFor('src/math.ts');
    expect(tried).toBe('a => b');
  });
  
  it('markFinished makes isShiftEnded true', () => {
    const shiftId = 'test-shift-10';
    const stateManager = new StateManager(testRunsDir, shiftId);
    stateManager.createInitial(shiftId, 6.5);
    
    expect(stateManager.isShiftEnded()).toBe(false);
    
    stateManager.markFinished();
    
    expect(stateManager.isShiftEnded()).toBe(true);
  });
  
  it('tracks shift end time', async () => {
    const shiftId = 'test-shift-11';
    const stateManager = new StateManager(testRunsDir, shiftId);
    // Very short shift: 0.000001 hours = 3.6ms
    stateManager.createInitial(shiftId, 0.000001);
    
    expect(stateManager.isShiftEnded()).toBe(false);
    
    // Wait for shift to end
    await new Promise(r => setTimeout(r, 10));
    
    expect(stateManager.isShiftEnded()).toBe(true);
  });
  
  it('gets bugs by status', () => {
    const shiftId = 'test-shift-12';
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