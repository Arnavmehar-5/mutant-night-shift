import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { ShiftState, BugRecord } from './state.js';
import { LogEntry } from './log.js';
import { readShift, latestShiftId, countResults, CountResult } from './report.js';

export interface StatusInfo {
  shiftId: string;
  running: boolean;
  pid: number | null;
  cycle: number;
  endTime: string | null;
  hoursLeft: number | null;
  lastActivity: string | null;
  counts: CountResult;
}

export function getStatus(runsDir: string, shiftId?: string): StatusInfo | null {
  const targetShiftId = shiftId ?? latestShiftId(runsDir);
  if (!targetShiftId) return null;
  
  const shift = readShift(runsDir, targetShiftId);
  if (!shift) return null;
  
  const { state, entries } = shift;
  
  // Check lock
  const lockPath = join(runsDir, targetShiftId, 'lock.json');
  let running = false;
  let pid: number | null = null;
  
  if (existsSync(lockPath)) {
    try {
      const lockData = JSON.parse(readFileSync(lockPath, 'utf-8'));
      pid = lockData.pid;
      // Check if process is alive
      if (pid !== null) {
        try {
          process.kill(pid, 0);
          running = true;
        } catch {
          running = false;
        }
      }
    } catch {
      // Lock file corrupted
    }
  }
  
  // Last activity from log entries
  let lastActivity: string | null = null;
  if (entries.length > 0) {
    lastActivity = entries[entries.length - 1].timestamp;
  }
  
  const endTime = state.endTime;
  let hoursLeft: number | null = null;
  if (endTime) {
    const remaining = (new Date(endTime).getTime() - Date.now()) / (1000 * 60 * 60);
    hoursLeft = remaining > 0 ? Math.round(remaining * 100) / 100 : 0;
  }
  
  const counts = countResults(state, entries);
  
  return {
    shiftId: targetShiftId,
    running,
    pid,
    cycle: state.currentCycle,
    endTime,
    hoursLeft,
    lastActivity,
    counts
  };
}

export function printStatus(status: StatusInfo | null): void {
  if (!status) {
    console.log('No shift found.');
    return;
  }
  
  const lines: string[] = [];
  lines.push('SHIFT STATUS');
  lines.push('============');
  lines.push(`Shift ID: ${status.shiftId}`);
  lines.push(`Running: ${status.running ? 'yes' : 'no'}`);
  if (status.pid) lines.push(`PID: ${status.pid}`);
  lines.push(`Cycle: ${status.cycle}`);
  if (status.endTime) lines.push(`End Time: ${status.endTime}`);
  if (status.hoursLeft !== null) lines.push(`Hours Left: ${status.hoursLeft.toFixed(2)}`);
  if (status.lastActivity) lines.push(`Last Activity: ${status.lastActivity}`);
  lines.push('');
  lines.push('COUNTS');
  lines.push('------');
  lines.push(`Cycles: ${status.counts.cycles}`);
  lines.push(`Caught: ${status.counts.caught}`);
  lines.push(`Invalid: ${status.counts.invalid}`);
  lines.push(`Errors: ${status.counts.errors}`);
  lines.push(`Unverified: ${status.counts.unverified}`);
  lines.push(`Rejected: ${status.counts.rejected}`);
  lines.push(`Committed: ${status.counts.committed}`);
  lines.push(`Gaps Found: ${status.counts.gapsFound}`);
  lines.push(`Resumes: ${status.counts.resumes}`);
  
  console.log(lines.join('\n'));
}