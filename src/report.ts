import { readFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { ShiftState, BugRecord } from './state.js';
import { LogEntry } from './log.js';

export function readShift(runsDir: string, shiftId: string): { state: ShiftState; entries: LogEntry[] } | null {
  const statePath = join(runsDir, shiftId, 'state.json');
  const logPath = join(runsDir, shiftId, 'shift.log');
  
  if (!existsSync(statePath) || !existsSync(logPath)) {
    return null;
  }
  
  let state: ShiftState;
  try {
    state = JSON.parse(readFileSync(statePath, 'utf-8')) as ShiftState;
  } catch {
    return null;
  }
  
  const logContent = readFileSync(logPath, 'utf-8');
  const lines = logContent.trim().split('\n').filter(line => line.length > 0);
  const entries: LogEntry[] = [];
  
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line) as LogEntry);
    } catch {
      // Skip broken lines
    }
  }
  
  return { state, entries };
}

export function latestShiftId(runsDir: string): string | null {
  if (!existsSync(runsDir)) {
    return null;
  }
  
  const entries = readdirSync(runsDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort()
    .reverse();
  
  return entries[0] ?? null;
}

export interface CountResult {
  cycles: number;
  caught: number;
  invalid: number;
  errors: number;
  unverified: number;
  rejected: number;
  committed: number;
  gapsFound: number;
  resumes: number;
}

export function countResults(state: ShiftState, entries: LogEntry[]): CountResult {
  const finishedStatuses = ['caught', 'invalid', 'error', 'unverified', 'rejected', 'committed'] as const;
  const bugsByStatus = new Map<string, number>();
  
  for (const bug of state.bugs) {
    bugsByStatus.set(bug.status, (bugsByStatus.get(bug.status) ?? 0) + 1);
  }
  
  const cycles = state.bugs.filter(b => finishedStatuses.includes(b.status as any)).length;
  const caught = bugsByStatus.get('caught') ?? 0;
  const invalid = bugsByStatus.get('invalid') ?? 0;
  const errors = bugsByStatus.get('error') ?? 0;
  const unverified = bugsByStatus.get('unverified') ?? 0;
  const rejected = bugsByStatus.get('rejected') ?? 0;
  const committed = bugsByStatus.get('committed') ?? 0;
  const gapsFound = unverified + rejected + committed;
  const resumes = entries.filter(e => e.status === 'resume').length;
  
  return { cycles, caught, invalid, errors, unverified, rejected, committed, gapsFound, resumes };
}

export interface MorningReportBug {
  id: string;
  file: string;
  reason: string;
  status: string;
  attempts: number;
  cycleId: number;
}

export interface MorningReportResume {
  cycleId: number;
  message: string;
  timestamp: string;
}

export interface MorningReport {
  shiftId: string;
  generatedAt: string;
  hours: number;
  counts: CountResult;
  bugs: MorningReportBug[];
  resumes: MorningReportResume[];
}

export function generateMorningReport(runsDir: string, shiftId: string): MorningReport | null {
  const shift = readShift(runsDir, shiftId);
  if (!shift) return null;
  
  const { state, entries } = shift;
  const counts = countResults(state, entries);
  
  let hours = 0;
  if (entries.length > 0) {
    const first = new Date(entries[0].timestamp).getTime();
    const last = new Date(entries[entries.length - 1].timestamp).getTime();
    hours = Math.round((last - first) / (1000 * 60 * 60) * 100) / 100;
  }
  
  const bugs: MorningReportBug[] = state.bugs.map(b => ({
    id: b.id,
    file: b.file,
    reason: b.reason,
    status: b.status,
    attempts: b.attempts,
    cycleId: b.cycleId
  }));
  
  const resumes: MorningReportResume[] = entries
    .filter(e => e.status === 'resume')
    .map(e => ({
      cycleId: e.cycleId,
      message: e.message,
      timestamp: e.timestamp
    }));
  
  return {
    shiftId,
    generatedAt: new Date().toISOString(),
    hours,
    counts,
    bugs,
    resumes
  };
}

export function formatMorningReport(report: MorningReport): string {
  const lines: string[] = [];
  lines.push('MORNING REPORT');
  lines.push('==============');
  lines.push(`Shift ID: ${report.shiftId}`);
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Duration: ${report.hours.toFixed(2)}h`);
  lines.push('');
  lines.push('COUNTS');
  lines.push('------');
  lines.push(`Cycles: ${report.counts.cycles}`);
  lines.push(`Caught: ${report.counts.caught}`);
  lines.push(`Invalid: ${report.counts.invalid}`);
  lines.push(`Errors: ${report.counts.errors}`);
  lines.push(`Unverified: ${report.counts.unverified}`);
  lines.push(`Rejected: ${report.counts.rejected}`);
  lines.push(`Committed: ${report.counts.committed}`);
  lines.push(`Gaps Found: ${report.counts.gapsFound}`);
  lines.push(`Resumes: ${report.counts.resumes}`);
  
  if (report.bugs.length > 0) {
    lines.push('');
    lines.push('BUGS');
    lines.push('----');
    for (const bug of report.bugs) {
      lines.push(`${bug.id}: ${bug.file} - ${bug.status} (attempts: ${bug.attempts}, cycle: ${bug.cycleId})`);
      lines.push(`  Reason: ${bug.reason}`);
    }
  }
  
  if (report.resumes.length > 0) {
    lines.push('');
    lines.push('RESUMES');
    lines.push('-------');
    for (const resume of report.resumes) {
      lines.push(`Cycle ${resume.cycleId}: ${resume.message} (${resume.timestamp})`);
    }
  }
  
  return lines.join('\n');
}

export function saveMorningReport(report: MorningReport, runsDir: string): void {
  const shiftDir = join(runsDir, report.shiftId);
  if (!existsSync(shiftDir)) {
    mkdirSync(shiftDir, { recursive: true });
  }
  
  const jsonPath = join(shiftDir, 'morning-report.json');
  const txtPath = join(shiftDir, 'morning-report.txt');
  
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf-8');
  writeFileSync(txtPath, formatMorningReport(report), 'utf-8');
}
