import { writeFileSync, readFileSync, mkdirSync, existsSync, renameSync, unlinkSync } from 'fs';
import { join } from 'path';

export interface BugRecord {
  id: string;
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
  attempts: number;
  status: 'pending' | 'caught' | 'needs-human' | 'test-written' | 'verified' | 'committed' | 'rejected';
  cycleId: number;
  createdAt: string;
  updatedAt: string;
}

export interface CheckpointData {
  cycleId: number;
  step: string;
  data: Record<string, unknown>;
  timestamp: string;
}

export interface ShiftState {
  shiftId: string;
  currentCycle: number;
  bugs: BugRecord[];
  endTime: string;
  checkpoint: CheckpointData | null;
  createdAt: string;
  updatedAt: string;
}

export class StateManager {
  private runsDir: string;
  private shiftId: string;
  private statePath: string;
  
  constructor(runsDir: string, shiftId: string) {
    this.runsDir = runsDir;
    this.shiftId = shiftId;
    this.statePath = join(runsDir, shiftId, 'state.json');
  }
  
  createInitial(shiftId: string, shiftHours: number): ShiftState {
    const now = new Date();
    const endTime = new Date(now.getTime() + shiftHours * 60 * 60 * 1000);
    
    const state: ShiftState = {
      shiftId,
      currentCycle: 0,
      bugs: [],
      endTime: endTime.toISOString(),
      checkpoint: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };
    
    this.save(state);
    return state;
  }
  
  save(state: ShiftState): void {
    const dir = join(this.runsDir, this.shiftId);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    
    // Atomic write: write to temp file then rename
    const tempPath = this.statePath + '.tmp';
    writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
    renameSync(tempPath, this.statePath);
  }
  
  load(): ShiftState | null {
    if (!existsSync(this.statePath)) {
      return null;
    }
    
    try {
      const content = readFileSync(this.statePath, 'utf-8');
      return JSON.parse(content) as ShiftState;
    } catch {
      return null;
    }
  }
  
  getCurrentCycle(): number {
    const state = this.load();
    return state?.currentCycle ?? 0;
  }
  
  incrementCycle(): number {
    const state = this.load();
    if (!state) return 0;
    
    state.currentCycle += 1;
    state.updatedAt = new Date().toISOString();
    this.save(state);
    return state.currentCycle;
  }
  
  addBug(bug: Omit<BugRecord, 'id' | 'createdAt' | 'updatedAt'>): BugRecord {
    const state = this.load();
    if (!state) throw new Error('State not initialized');
    
    const newBug: BugRecord = {
      ...bug,
      id: `bug-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    
    state.bugs.push(newBug);
    state.updatedAt = new Date().toISOString();
    this.save(state);
    
    return newBug;
  }
  
  updateBug(bugId: string, updates: Partial<BugRecord>): BugRecord | null {
    const state = this.load();
    if (!state) return null;
    
    const index = state.bugs.findIndex(b => b.id === bugId);
    if (index === -1) return null;
    
    state.bugs[index] = {
      ...state.bugs[index],
      ...updates,
      updatedAt: new Date().toISOString()
    };
    
    state.updatedAt = new Date().toISOString();
    this.save(state);
    
    return state.bugs[index];
  }
  
  getBug(bugId: string): BugRecord | null {
    const state = this.load();
    if (!state) return null;
    return state.bugs.find(b => b.id === bugId) ?? null;
  }
  
  hasBugBeenTried(file: string, originalText: string): boolean {
    const state = this.load();
    if (!state) return false;
    
    return state.bugs.some(b => 
      b.file === file && b.originalText === originalText
    );
  }
  
  getBugsByStatus(status: BugRecord['status']): BugRecord[] {
    const state = this.load();
    if (!state) return [];
    return state.bugs.filter(b => b.status === status);
  }
  
  getPendingBugs(): BugRecord[] {
    const state = this.load();
    if (!state) return [];
    return state.bugs.filter(b => b.status === 'pending' && b.attempts < 2);
  }
  
  setCheckpoint(cycleId: number, step: string, data: Record<string, unknown>): void {
    const state = this.load();
    if (!state) return;
    
    state.checkpoint = {
      cycleId,
      step,
      data,
      timestamp: new Date().toISOString()
    };
    state.updatedAt = new Date().toISOString();
    this.save(state);
  }
  
  getCheckpoint(): CheckpointData | null {
    const state = this.load();
    return state?.checkpoint ?? null;
  }
  
  clearCheckpoint(): void {
    const state = this.load();
    if (!state) return;
    
    state.checkpoint = null;
    state.updatedAt = new Date().toISOString();
    this.save(state);
  }
  
  isShiftEnded(): boolean {
    const state = this.load();
    if (!state) return true;
    return new Date() > new Date(state.endTime);
  }
  
  getEndTime(): Date | null {
    const state = this.load();
    if (!state) return null;
    return new Date(state.endTime);
  }
}