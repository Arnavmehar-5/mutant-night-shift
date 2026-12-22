import { writeFileSync, readFileSync, mkdirSync, existsSync, renameSync } from 'fs';
import { join } from 'path';
import type { StepResult } from './steps/types.js';

export interface BugRecord {
  id: string;
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
  attempts: number;
  status: 'pending' | 'caught' | 'needs-human' | 'test-written' | 'verified' | 'committed' | 'rejected' | 'invalid' | 'error' | 'unverified';
  cycleId: number;
  createdAt: string;
  updatedAt: string;
}

export interface ShiftState {
  shiftId: string;
  currentCycle: number;
  bugs: BugRecord[];
  endTime: string;
  finished?: boolean;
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
  
  recordResult(cycleId: number, file: string, r: StepResult): void {
    const status = r.outcome === 'continue' ? 'error' : r.outcome;
    const originalText = r.bug?.originalText ?? '';
    const replacementText = r.bug?.replacementText ?? '';
    const reason = r.bug?.reason ?? r.message;
    
    this.addBug({
      cycleId,
      file,
      attempts: 1,
      status,
      originalText,
      replacementText,
      reason
    });
  }
  
  hasResult(cycleId: number): boolean {
    const state = this.load();
    if (!state) return false;
    return state.bugs.some(b => b.cycleId === cycleId);
  }
  
  triedFor(file: string): string {
    const state = this.load();
    if (!state) return '';
    
    return state.bugs
      .filter(b => b.file === file && b.originalText !== '')
      .map(b => `${b.originalText} => ${b.replacementText}`)
      .join('\n');
  }
  
  markFinished(): void {
    const state = this.load();
    if (!state) return;
    
    state.finished = true;
    state.updatedAt = new Date().toISOString();
    this.save(state);
  }
  
  isShiftEnded(): boolean {
    const state = this.load();
    if (!state) return true;
    if (state.finished) return true;
    return new Date() > new Date(state.endTime);
  }
  
  getEndTime(): Date | null {
    const state = this.load();
    if (!state) return null;
    return new Date(state.endTime);
  }
}