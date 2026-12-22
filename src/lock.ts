import { writeFileSync, readFileSync, unlinkSync, mkdirSync, existsSync, rmSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

export interface LockData {
  pid: number;
  shiftId: string;
  startTime: string;
  lastHeartbeat: string;
}

export class ShiftLock {
  private runsDir: string;
  private shiftId: string;
  private lockPath: string;
  private held: boolean = false;
  
  constructor(runsDir: string, shiftId: string) {
    this.runsDir = runsDir;
    this.shiftId = shiftId;
    this.lockPath = join(runsDir, shiftId, 'lock.json');
  }
  
  getLockPath(): string {
    return this.lockPath;
  }
  
  isHeld(): boolean {
    return this.held;
  }
  
  acquire(): boolean {
    // Check if lock already exists
    if (existsSync(this.lockPath)) {
      try {
        const content = readFileSync(this.lockPath, 'utf-8');
        const lockData: LockData = JSON.parse(content);
        
        // Check if the process is still alive
        if (this.isProcessAlive(lockData.pid)) {
          // Lock is held by a live process
          return false;
        }
        // Process is dead, remove stale lock
        unlinkSync(this.lockPath);
      } catch {
        // Corrupted lock file, remove it
        unlinkSync(this.lockPath);
      }
    }
    
    // Create directory if needed
    const dir = join(this.runsDir, this.shiftId);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    
    // Write new lock
    const lockData: LockData = {
      pid: process.pid,
      shiftId: this.shiftId,
      startTime: new Date().toISOString(),
      lastHeartbeat: new Date().toISOString()
    };
    
    writeFileSync(this.lockPath, JSON.stringify(lockData, null, 2), 'utf-8');
    this.held = true;
    return true;
  }
  
  release(): void {
    if (this.held && existsSync(this.lockPath)) {
      try {
        const content = readFileSync(this.lockPath, 'utf-8');
        const lockData: LockData = JSON.parse(content);
        // Only release if we own the lock
        if (lockData.pid === process.pid) {
          unlinkSync(this.lockPath);
          this.held = false;
        }
      } catch {
        // Ignore errors
      }
    }
  }
  
  heartbeat(): void {
    if (this.held && existsSync(this.lockPath)) {
      try {
        const content = readFileSync(this.lockPath, 'utf-8');
        const lockData: LockData = JSON.parse(content);
        if (lockData.pid === process.pid) {
          lockData.lastHeartbeat = new Date().toISOString();
          writeFileSync(this.lockPath, JSON.stringify(lockData, null, 2), 'utf-8');
        }
      } catch {
        // Ignore errors
      }
    }
  }
  
  private isProcessAlive(pid: number): boolean {
    try {
      // On Unix, signal 0 checks if process exists without sending a signal
      // On Windows, this will throw for non-existent processes
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}