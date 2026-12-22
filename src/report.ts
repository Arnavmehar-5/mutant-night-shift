import { readFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { ShiftLogger, LogEntry } from './log.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface CycleLogData {
  bug?: { id: string };
  [key: string]: unknown;
}

export interface MorningReport {
  shiftId: string;
  generatedAt: string;
  shiftDurationHours: number;
  bugsTried: number;
  bugsCaught: number;
  gapsFound: number;
  testsAdded: number;
  testsRejected: number;
  crashResumes: number;
  cyclesCompleted: number;
  cyclesFailed: number;
  bugsNeedingHuman: number;
  details: {
    bugs: Array<{
      id: string;
      file: string;
      reason: string;
      status: string;
      attempts: number;
      cycleId: number;
    }>;
    cycles: Array<{
      cycleId: number;
      status: 'completed' | 'failed' | 'skipped';
      bugId?: string;
      message: string;
    }>;
    resumes: Array<{
      cycleId: number;
      step: string;
      timestamp: string;
    }>;
  };
}

export function generateMorningReport(runsDir: string, shiftId: string): MorningReport | null {
  const logPath = join(runsDir, shiftId, 'shift.log.jsonl');
  const statePath = join(runsDir, shiftId, 'state.json');
  
  if (!existsSync(logPath) || !existsSync(statePath)) {
    return null;
  }
  
  // Parse log entries
  const logContent = readFileSync(logPath, 'utf-8');
  const logEntries: LogEntry[] = logContent
    .trim()
    .split('\n')
    .filter(line => line.length > 0)
    .map(line => JSON.parse(line));
  
  // Parse state
  const stateContent = readFileSync(statePath, 'utf-8');
  const state = JSON.parse(stateContent);
  
  // Calculate metrics
  const bugsTried = state.bugs.length;
  const bugsCaught = state.bugs.filter((b: any) => b.status === 'caught').length;
  const gapsFound = state.bugs.filter((b: any) => b.status === 'test-written' || b.status === 'verified' || b.status === 'committed').length;
  const testsAdded = state.bugs.filter((b: any) => b.status === 'committed').length;
  const testsRejected = state.bugs.filter((b: any) => b.status === 'discarded').length;
  const bugsNeedingHuman = state.bugs.filter((b: any) => b.status === 'needs-human').length;
  
  const cycleEntries = logEntries.filter(e => e.step === 'cycle');
  const cyclesCompleted = cycleEntries.filter(e => e.status === 'success').length;
  const cyclesFailed = cycleEntries.filter(e => e.status === 'failure').length;
  
  const resumeEntries = logEntries.filter(e => e.status === 'resume');
  const crashResumes = resumeEntries.length;
  
  const shiftStartEntry = logEntries.find(e => e.step === 'shift' && e.status === 'start');
  const shiftEndEntry = logEntries.find(e => e.step === 'shift' && e.status === 'success');
  
  let shiftDurationHours = 0;
  if (shiftStartEntry && shiftEndEntry) {
    shiftDurationHours = (new Date(shiftEndEntry.timestamp).getTime() - new Date(shiftStartEntry.timestamp).getTime()) / (1000 * 60 * 60);
  }
  
  const details = {
    bugs: state.bugs.map((b: any) => ({
      id: b.id,
      file: b.file,
      reason: b.reason,
      status: b.status,
      attempts: b.attempts,
      cycleId: b.cycleId
    })),
    cycles: cycleEntries.map(e => {
      const data = e.data as CycleLogData | undefined;
      return {
        cycleId: e.cycleId,
        status: (e.status === 'success' ? 'completed' : e.status === 'failure' ? 'failed' : 'skipped') as 'completed' | 'failed' | 'skipped',
        bugId: data?.bug?.id,
        message: e.message
      };
    }),
    resumes: resumeEntries.map(e => ({
      cycleId: e.cycleId,
      step: e.step,
      timestamp: e.timestamp
    }))
  };
  
  return {
    shiftId,
    generatedAt: new Date().toISOString(),
    shiftDurationHours: Math.round(shiftDurationHours * 100) / 100,
    bugsTried,
    bugsCaught,
    gapsFound,
    testsAdded,
    testsRejected,
    crashResumes,
    cyclesCompleted,
    cyclesFailed,
    bugsNeedingHuman,
    details
  };
}

export function saveMorningReport(report: MorningReport, runsDir: string): void {
  const reportPath = join(runsDir, report.shiftId, 'morning-report.json');
  const dir = dirname(reportPath);
  
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  
  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');
}

export function printMorningReport(report: MorningReport): void {
  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║                    MORNING REPORT                            ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║ Shift ID: ${report.shiftId.padEnd(50)} ║`);
  console.log(`║ Generated: ${report.generatedAt.padEnd(49)} ║`);
  console.log(`║ Duration: ${String(report.shiftDurationHours).padEnd(50)} ║`);
  console.log('╠══════════════════════════════════════════════════════════════╣');
  console.log(`║ Bugs Tried:        ${String(report.bugsTried).padEnd(41)} ║`);
  console.log(`║ Bugs Caught:       ${String(report.bugsCaught).padEnd(41)} ║`);
  console.log(`║ Gaps Found:        ${String(report.gapsFound).padEnd(41)} ║`);
  console.log(`║ Tests Added:       ${String(report.testsAdded).padEnd(41)} ║`);
  console.log(`║ Tests Rejected:    ${String(report.testsRejected).padEnd(41)} ║`);
  console.log(`║ Bugs Needing Human:${String(report.bugsNeedingHuman).padEnd(41)} ║`);
  console.log(`║ Crash Resumes:     ${String(report.crashResumes).padEnd(41)} ║`);
  console.log(`║ Cycles Completed:  ${String(report.cyclesCompleted).padEnd(41)} ║`);
  console.log(`║ Cycles Failed:     ${String(report.cyclesFailed).padEnd(41)} ║`);
  console.log('╚══════════════════════════════════════════════════════════════╝');
  
  if (report.details.resumes.length > 0) {
    console.log('\nCrash Resumes:');
    for (const resume of report.details.resumes) {
      console.log(`  Cycle ${resume.cycleId}: resumed at ${resume.step} (${resume.timestamp})`);
    }
  }
  
  if (report.details.bugs.length > 0) {
    console.log('\nBug Details:');
    for (const bug of report.details.bugs) {
      console.log(`  ${bug.id}: ${bug.file} - ${bug.status} (attempts: ${bug.attempts})`);
      console.log(`    Reason: ${bug.reason}`);
    }
  }
}
