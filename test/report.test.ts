import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { countResults, generateMorningReport } from '../src/report.js';
import type { ShiftState } from '../src/state.js';
import type { LogEntry } from '../src/log.js';

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'report-test-'));
}

function cleanupTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

function createShiftState(overrides: Partial<ShiftState> = {}): ShiftState {
  const now = new Date().toISOString();
  return {
    shiftId: '2024-01-15T10-30-00',
    currentCycle: 5,
    bugs: [],
    endTime: new Date(Date.now() + 3600000).toISOString(),
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function createLogEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    shiftId: '2024-01-15T10-30-00',
    cycleId: 1,
    step: 'shift',
    status: 'start',
    message: 'Test entry',
    timestamp: new Date().toISOString(),
    ...overrides
  };
}

describe('countResults', () => {
  it('returns zeros for empty state and entries', () => {
    const state = createShiftState({ bugs: [] });
    const entries: LogEntry[] = [];
    
    const result = countResults(state, entries);
    
    expect(result).toEqual({
      cycles: 0,
      caught: 0,
      invalid: 0,
      errors: 0,
      unverified: 0,
      rejected: 0,
      committed: 0,
      gapsFound: 0,
      resumes: 0
    });
  });

  it('counts bugs by status correctly', () => {
    const state = createShiftState({
      bugs: [
        { id: 'bug-1', file: 'a.ts', originalText: '', replacementText: '', reason: 'r1', attempts: 1, status: 'caught', cycleId: 1, createdAt: '', updatedAt: '' },
        { id: 'bug-2', file: 'b.ts', originalText: '', replacementText: '', reason: 'r2', attempts: 1, status: 'caught', cycleId: 2, createdAt: '', updatedAt: '' },
        { id: 'bug-3', file: 'c.ts', originalText: '', replacementText: '', reason: 'r3', attempts: 1, status: 'invalid', cycleId: 3, createdAt: '', updatedAt: '' },
        { id: 'bug-4', file: 'd.ts', originalText: '', replacementText: '', reason: 'r4', attempts: 1, status: 'error', cycleId: 4, createdAt: '', updatedAt: '' },
        { id: 'bug-5', file: 'e.ts', originalText: '', replacementText: '', reason: 'r5', attempts: 1, status: 'unverified', cycleId: 5, createdAt: '', updatedAt: '' },
        { id: 'bug-6', file: 'f.ts', originalText: '', replacementText: '', reason: 'r6', attempts: 1, status: 'rejected', cycleId: 6, createdAt: '', updatedAt: '' },
        { id: 'bug-7', file: 'g.ts', originalText: '', replacementText: '', reason: 'r7', attempts: 1, status: 'committed', cycleId: 7, createdAt: '', updatedAt: '' },
      ]
    });
    const entries: LogEntry[] = [];
    
    const result = countResults(state, entries);
    
    expect(result.cycles).toBe(7);
    expect(result.caught).toBe(2);
    expect(result.invalid).toBe(1);
    expect(result.errors).toBe(1);
    expect(result.unverified).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.committed).toBe(1);
    expect(result.gapsFound).toBe(3); // unverified + rejected + committed
    expect(result.resumes).toBe(0);
  });

  it('counts resume entries from log', () => {
    const state = createShiftState({ bugs: [] });
    const entries: LogEntry[] = [
      createLogEntry({ cycleId: 1, status: 'resume', step: 'shift', message: 'Resume 1' }),
      createLogEntry({ cycleId: 2, status: 'start', step: 'shift', message: 'Start' }),
      createLogEntry({ cycleId: 3, status: 'resume', step: 'shift', message: 'Resume 2' }),
      createLogEntry({ cycleId: 4, status: 'resume', step: 'analyze', message: 'Wrong step' }), // not shift step
    ];
    
    const result = countResults(state, entries);
    
    expect(result.resumes).toBe(2);
  });

  it('handles all bug statuses', () => {
    const statuses: ShiftState['bugs'][0]['status'][] = [
      'pending', 'caught', 'needs-human', 'test-written', 'verified',
      'committed', 'rejected', 'invalid', 'error', 'unverified'
    ];
    
    const state = createShiftState({
      bugs: statuses.map((status, i) => ({
        id: `bug-${i}`,
        file: `file${i}.ts`,
        originalText: '',
        replacementText: '',
        reason: `reason ${i}`,
        attempts: 1,
        status,
        cycleId: i + 1,
        createdAt: '',
        updatedAt: ''
      }))
    });
    const entries: LogEntry[] = [];
    
    const result = countResults(state, entries);
    
    expect(result.cycles).toBe(10);
    expect(result.caught).toBe(1);
    expect(result.invalid).toBe(1);
    expect(result.errors).toBe(1);
    expect(result.unverified).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.committed).toBe(1);
    expect(result.gapsFound).toBe(3); // unverified + rejected + committed
  });
});

describe('generateMorningReport', () => {
  let tempDir: string;
  let shiftDir: string;
  let shiftId: string;

  beforeEach(() => {
    tempDir = createTempDir();
    shiftId = '2024-01-15T10-30-00';
    shiftDir = join(tempDir, shiftId);
    mkdirSync(shiftDir, { recursive: true });
  });

  afterEach(() => {
    cleanupTempDir(tempDir);
  });

  it('returns null when shift does not exist', () => {
    const result = generateMorningReport(tempDir, 'nonexistent-shift');
    expect(result).toBeNull();
  });

  it('returns null when state.json is missing', () => {
    // Only create log file, not state.json
    writeFileSync(join(shiftDir, 'shift.log'), '', 'utf-8');
    
    const result = generateMorningReport(tempDir, shiftId);
    expect(result).toBeNull();
  });

  it('returns null when shift.log is missing', () => {
    // Only create state.json, not shift.log
    const state = createShiftState({ shiftId });
    writeFileSync(join(shiftDir, 'state.json'), JSON.stringify(state), 'utf-8');
    
    const result = generateMorningReport(tempDir, shiftId);
    expect(result).toBeNull();
  });

  it('generates report with correct structure', () => {
    const state = createShiftState({
      shiftId,
      bugs: [
        { id: 'bug-1', file: 'src/a.ts', originalText: 'old', replacementText: 'new', reason: 'Fix typo', attempts: 2, status: 'caught', cycleId: 1, createdAt: '', updatedAt: '' },
        { id: 'bug-2', file: 'src/b.ts', originalText: 'bad', replacementText: 'good', reason: 'Logic error', attempts: 1, status: 'committed', cycleId: 2, createdAt: '', updatedAt: '' },
      ]
    });
    writeFileSync(join(shiftDir, 'state.json'), JSON.stringify(state), 'utf-8');

    const baseTime = new Date('2024-01-15T10:30:00Z').getTime();
    const logEntries = [
      { shiftId, cycleId: 1, step: 'shift', status: 'start', message: 'Start', timestamp: new Date(baseTime).toISOString() },
      { shiftId, cycleId: 1, step: 'shift', status: 'resume', message: 'Resumed after break', timestamp: new Date(baseTime + 3600000).toISOString() },
      { shiftId, cycleId: 2, step: 'shift', status: 'success', message: 'Done', timestamp: new Date(baseTime + 7200000).toISOString() },
    ];
    const logContent = logEntries.map(e => JSON.stringify(e)).join('\n') + '\n';
    writeFileSync(join(shiftDir, 'shift.log'), logContent, 'utf-8');

    const report = generateMorningReport(tempDir, shiftId);

    expect(report).not.toBeNull();
    expect(report!.shiftId).toBe(shiftId);
    expect(report!.generatedAt).toBeDefined();
    expect(report!.hours).toBeCloseTo(2, 1); // 2 hours between first and last entry
    expect(report!.counts.cycles).toBe(2);
    expect(report!.counts.caught).toBe(1);
    expect(report!.counts.committed).toBe(1);
    expect(report!.counts.gapsFound).toBe(1);
    expect(report!.counts.resumes).toBe(1);
    expect(report!.bugs).toHaveLength(2);
    expect(report!.bugs[0].id).toBe('bug-1');
    expect(report!.bugs[0].file).toBe('src/a.ts');
    expect(report!.bugs[0].status).toBe('caught');
    expect(report!.bugs[0].attempts).toBe(2);
    expect(report!.bugs[0].cycleId).toBe(1);
    expect(report!.resumes).toHaveLength(1);
    expect(report!.resumes[0].cycleId).toBe(1);
    expect(report!.resumes[0].message).toBe('Resumed after break');
  });

  it('calculates hours correctly with single entry', () => {
    const state = createShiftState({ shiftId, bugs: [] });
    writeFileSync(join(shiftDir, 'state.json'), JSON.stringify(state), 'utf-8');

    const logContent = JSON.stringify({
      shiftId, cycleId: 1, step: 'shift', status: 'start', message: 'Start',
      timestamp: new Date('2024-01-15T10:30:00Z').toISOString()
    }) + '\n';
    writeFileSync(join(shiftDir, 'shift.log'), logContent, 'utf-8');

    const report = generateMorningReport(tempDir, shiftId);

    expect(report).not.toBeNull();
    expect(report!.hours).toBe(0);
  });

  it('handles empty log file', () => {
    const state = createShiftState({ shiftId, bugs: [] });
    writeFileSync(join(shiftDir, 'state.json'), JSON.stringify(state), 'utf-8');
    writeFileSync(join(shiftDir, 'shift.log'), '', 'utf-8');

    const report = generateMorningReport(tempDir, shiftId);

    expect(report).not.toBeNull();
    expect(report!.hours).toBe(0);
    expect(report!.counts.resumes).toBe(0);
    expect(report!.resumes).toHaveLength(0);
  });

  it('skips broken log lines', () => {
    const state = createShiftState({ shiftId, bugs: [] });
    writeFileSync(join(shiftDir, 'state.json'), JSON.stringify(state), 'utf-8');

    const logContent = [
      JSON.stringify({ shiftId, cycleId: 1, step: 'shift', status: 'start', message: 'Start', timestamp: new Date().toISOString() }),
      'not valid json',
      JSON.stringify({ shiftId, cycleId: 2, step: 'shift', status: 'resume', message: 'Resume', timestamp: new Date().toISOString() }),
      '',
      JSON.stringify({ shiftId, cycleId: 3, step: 'shift', status: 'success', message: 'Done', timestamp: new Date().toISOString() }),
    ].join('\n') + '\n';
    writeFileSync(join(shiftDir, 'shift.log'), logContent, 'utf-8');

    const report = generateMorningReport(tempDir, shiftId);

    expect(report).not.toBeNull();
    expect(report!.counts.resumes).toBe(1);
    expect(report!.resumes).toHaveLength(1);
  });

  it('includes all bug fields in report', () => {
    const state = createShiftState({
      shiftId,
      bugs: [{
        id: 'bug-full',
        file: 'src/full.ts',
        originalText: 'original',
        replacementText: 'replaced',
        reason: 'Full reason',
        attempts: 3,
        status: 'unverified',
        cycleId: 5,
        createdAt: '2024-01-15T10:00:00Z',
        updatedAt: '2024-01-15T11:00:00Z'
      }]
    });
    writeFileSync(join(shiftDir, 'state.json'), JSON.stringify(state), 'utf-8');
    writeFileSync(join(shiftDir, 'shift.log'), JSON.stringify({
      shiftId, cycleId: 1, step: 'shift', status: 'start', message: 'Start', timestamp: new Date().toISOString()
    }) + '\n', 'utf-8');

    const report = generateMorningReport(tempDir, shiftId);

    expect(report).not.toBeNull();
    expect(report!.bugs).toHaveLength(1);
    const bug = report!.bugs[0];
    expect(bug.id).toBe('bug-full');
    expect(bug.file).toBe('src/full.ts');
    expect(bug.reason).toBe('Full reason');
    expect(bug.status).toBe('unverified');
    expect(bug.attempts).toBe(3);
    expect(bug.cycleId).toBe(5);
  });
});
