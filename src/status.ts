import { readFileSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { StateManager } from './state.js';
import { ShiftLogger, LogEntry } from './log.js';
import { generateMorningReport } from './report.js';

export interface StatusInfo {
  shiftId: string;
  isRunning: boolean;
  currentCycle: number;
  shiftEndTime: string | null;
  timeRemainingHours: number | null;
  bugsTried: number;
  bugsCaught: number;
  gapsFound: number;
  testsAdded: number;
  testsRejected: number;
  crashResumes: number;
  lastActivity: string | null;
  lockHeld: boolean;
  lockPid: number | null;
}

export function getStatus(runsDir: string, shiftId?: string): StatusInfo | null {
  // Find the shift to check
  let targetShiftId = shiftId;
  
  if (!targetShiftId) {
    // Find latest shift
    if (!existsSync(runsDir)) return null;
    const entries = readdirSync(runsDir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name)
      .sort()
      .reverse();
    
    if (entries.length === 0) return null;
    targetShiftId = entries[0];
  }
  
  const stateManager = new StateManager(runsDir, targetShiftId);
  const state = stateManager.load();
  
  if (!state) return null;
  
  // Check lock
  const { ShiftLock } = require('./lock.js');
  const lock = new ShiftLock(runsDir, targetShiftId);
  const lockHeld = lock.isHeld();
  
  let lockPid: number | null = null;
  if (lockHeld) {
    try {
      const { readFileSync } = require('fs');
      const lockContent = readFileSync(lock.getLockPath(), 'utf-8');
      const lockData = JSON.parse(lockContent);
      lockPid = lockData.pid;
    } catch {
      lockPid = null;
    }
  }
  
  // Get last activity from log
  const logPath = join(runsDir, targetShiftId, 'shift.log.jsonl');
  let lastActivity: string | null = null;
  
  if (existsSync(logPath)) {
    const logContent = readFileSync(logPath, 'utf-8');
    const lines = logContent.trim().split('\n').filter(l => l.length > 0);
    if (lines.length > 0) {
      const lastEntry = JSON.parse(lines[lines.length - 1]);
      lastActivity = lastEntry.timestamp;
    }
  }
  
  const isRunning = lockHeld && !stateManager.isShiftEnded();
  const shiftEndTime = state.endTime;
  let timeRemainingHours: number | null = null;
  
  if (shiftEndTime) {
    const remaining = (new Date(shiftEndTime).getTime() - Date.now()) / (1000 * 60 * 60);
    timeRemainingHours = remaining > 0 ? Math.round(remaining * 100) / 100 : 0;
  }
  
  const bugsTried = state.bugs.length;
  const bugsCaught = state.bugs.filter((b: any) => b.status === 'caught').length;
  const gapsFound = state.bugs.filter((b: any) => b.status === 'test-written' || b.status === 'verified' || b.status === 'committed').length;
  const testsAdded = state.bugs.filter((b: any) => b.status === 'committed').length;
  const testsRejected = state.bugs.filter((b: any) => b.status === 'discarded').length;
  
  const resumeEntries: LogEntry[] = [];
  if (existsSync(logPath)) {
    const logContent = readFileSync(logPath, 'utf-8');
    const logEntries: LogEntry[] = logContent
      .trim()
      .split('\n')
      .filter(line => line.length > 0)
      .map(line => JSON.parse(line));
    resumeEntries.push(...logEntries.filter(e => e.status === 'resume'));
  }
  
  return {
    shiftId: targetShiftId,
    isRunning,
    currentCycle: state.currentCycle,
    shiftEndTime,
    timeRemainingHours,
    bugsTried,
    bugsCaught,
    gapsFound,
    testsAdded,
    testsRejected,
    crashResumes: resumeEntries.length,
    lastActivity,
    lockHeld,
    lockPid
  };
}

export function printStatus(status: StatusInfo | null): void {
  if (!status) {
    console.log('No shift found.');
    return;
  }
  
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║                      SHIFT STATUS                            ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║ Shift ID: ${status.shiftId.padEnd(50)} ║`);
  console.log(`║ Status: ${(status.isRunning ? 'RUNNING' : 'STOPPED').padEnd(52)} ║`);
  console.log(`║ Current Cycle: ${String(status.currentCycle).padEnd(45)} ║`);
  
  if (status.shiftEndTime) {
    console.log(`║ Shift Ends: ${status.shiftEndTime.padEnd(48)} ║`);
  }
  
  if (status.timeRemainingHours !== null) {
    console.log(`║ Time Remaining: ${String(status.timeRemainingHours + 'h').padEnd(44)} ║`);
  }
  
  console.log(`║ Lock Held: ${String(status.lockHeld).padEnd(49)} ║`);
  if (status.lockPid) {
    console.log(`║ Lock PID: ${String(status.lockPid).padEnd(50)} ║`);
  }
  
  if (status.lastActivity) {
    console.log(`║ Last Activity: ${status.lastActivity.padEnd(45)} ║`);
  }
  
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║ Bugs Tried:        ${String(status.bugsTried).padEnd(41)} ║`);
  console.log(`║ Bugs Caught:       ${String(status.bugsCaught).padEnd(41)} ║`);
  console.log(`║ Gaps Found:        ${String(status.gapsFound).padEnd(41)} ║`);
  console.log(`║ Tests Added:       ${String(status.testsAdded).padEnd(41)} ║`);
  console.log(`║ Tests Rejected:    ${String(status.testsRejected).padEnd(41)} ║`);
  console.log(`║ Crash Resumes:     ${String(status.crashResumes).padEnd(41)} ║`);
  console.log('╚══════════════════════════════════════════════════════════════╝');
}