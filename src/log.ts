import { writeFileSync, appendFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';

export interface LogEntry {
  shiftId: string;
  cycleId: number;
  step: string;
  status: 'start' | 'success' | 'failure' | 'skip' | 'resume';
  message: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

export function generateShiftId(): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  const hours = String(now.getUTCHours()).padStart(2, '0');
  const minutes = String(now.getUTCMinutes()).padStart(2, '0');
  const seconds = String(now.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}-${minutes}-${seconds}`;
}

export class ShiftLogger {
  private shiftId: string;
  private runsDir: string;
  private logPath: string;
  
  constructor(runsDir: string, shiftId: string) {
    this.runsDir = runsDir;
    this.shiftId = shiftId;
    this.logPath = join(runsDir, shiftId, 'shift.log');
    
    // Ensure directory exists
    const dir = join(runsDir, shiftId);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }
  
  getLogPath(): string {
    return this.logPath;
  }
  
  private writeEntry(entry: LogEntry): void {
    const line = JSON.stringify(entry) + '\n';
    appendFileSync(this.logPath, line, 'utf-8');
  }
  
  startStep(cycleId: number, step: string, message: string, data?: Record<string, unknown>): void {
    this.writeEntry({
      shiftId: this.shiftId,
      cycleId,
      step,
      status: 'start',
      message,
      timestamp: new Date().toISOString(),
      data
    });
  }
  
  success(cycleId: number, step: string, message: string, data?: Record<string, unknown>): void {
    this.writeEntry({
      shiftId: this.shiftId,
      cycleId,
      step,
      status: 'success',
      message,
      timestamp: new Date().toISOString(),
      data
    });
  }
  
  failure(cycleId: number, step: string, message: string, data?: Record<string, unknown>): void {
    this.writeEntry({
      shiftId: this.shiftId,
      cycleId,
      step,
      status: 'failure',
      message,
      timestamp: new Date().toISOString(),
      data
    });
  }
  
  skip(cycleId: number, step: string, message: string, data?: Record<string, unknown>): void {
    this.writeEntry({
      shiftId: this.shiftId,
      cycleId,
      step,
      status: 'skip',
      message,
      timestamp: new Date().toISOString(),
      data
    });
  }
  
  resume(cycleId: number, step: string, message: string, data?: Record<string, unknown>): void {
    this.writeEntry({
      shiftId: this.shiftId,
      cycleId,
      step,
      status: 'resume',
      message,
      timestamp: new Date().toISOString(),
      data
    });
  }
}