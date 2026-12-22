import { Config } from './config.js';
import { ShiftLogger, generateShiftId } from './log.js';
import { ShiftLock } from './lock.js';
import { StateManager } from './state.js';
import { runCycle, resumeCycle, CycleContext } from './cycle.js';
import { pickSourceFile } from './pick-source.js';
import { join } from 'path';

export interface WorkerOptions {
  config: Config;
  runsDir: string;
}

export async function runWorker(options: WorkerOptions): Promise<void> {
  const { config, runsDir } = options;
  const shiftId = generateShiftId();
  
  // Acquire lock
  const lock = new ShiftLock(runsDir, shiftId);
  if (!lock.acquire()) {
    throw new Error(`Could not acquire lock for shift ${shiftId}. Another shift may be running.`);
  }
  
  const logger = new ShiftLogger(runsDir, shiftId);
  const stateManager = new StateManager(runsDir, shiftId);
  
  let state = stateManager.load();
  
  if (state && !stateManager.isShiftEnded()) {
    logger.resume(state.currentCycle, 'shift', `RESUMED shift ${shiftId} from cycle ${state.currentCycle}`);
  } else {
    state = stateManager.createInitial(shiftId, config.shiftHours);
    stateManager.save(state);
    logger.startStep(0, 'shift', `Starting shift ${shiftId} for ${config.shiftHours} hours`);
  }
  
  // Heartbeat interval
  const heartbeatInterval = setInterval(() => {
    lock.heartbeat();
    stateManager.save(stateManager.load()!); // Persist end time
  }, 30000);
  
  try {
    while (!stateManager.isShiftEnded()) {
      const currentCycle = stateManager.incrementCycle();
      state = stateManager.load()!;
      
      logger.startStep(currentCycle, 'cycle', `Starting cycle ${currentCycle}`);
      
      // Pick source file for this cycle
      const file = pickSourceFile(config.targetRepo, currentCycle);
      if (!file) {
        logger.failure(currentCycle, 'pick-source', 'No source file found');
        break;
      }
      
      const sourceContent = await import('fs').then(fs => fs.readFileSync(join(config.targetRepo, file), 'utf-8'));
      
      const context: CycleContext = {
        cycleId: currentCycle,
        shiftId,
        config,
        logger,
        stateManager,
        runsDir,
        worktreePath: join(config.worktreeBaseDir, shiftId, `cycle-${currentCycle}`),
        branchName: `cycle-${shiftId}-${currentCycle}`
      };
      
      let result: { success: boolean; message: string };
      
      // Check if we're resuming a cycle
      const checkpoint = stateManager.getCheckpoint();
      if (checkpoint && checkpoint.cycleId === currentCycle) {
        result = await resumeCycle(context);
      } else {
        // Add the file and source to the context for the first run
        result = await runCycle(context);
      }
      
      if (!result.success) {
        logger.failure(currentCycle, 'cycle', `Cycle failed: ${result.message}`);
        // Don't end shift on single cycle failure
        // But track attempts for the bug
        const bug = stateManager.getBugsByStatus('pending')[0];
        if (bug && bug.attempts >= 2) {
          stateManager.updateBug(bug.id, { status: 'needs-human' });
          logger.failure(currentCycle, 'cycle', `Bug ${bug.id} needs human after 2 attempts`);
        }
      } else {
        logger.success(currentCycle, 'cycle', `Cycle completed: ${result.message}`);
      }
      
      // Check if max cycles reached
      if (config.maxCycles > 0 && currentCycle >= config.maxCycles) {
        logger.success(0, 'shift', `Max cycles (${config.maxCycles}) reached`);
        break;
      }
      
      // Gap between cycles
      await new Promise(r => setTimeout(r, config.cycleGapMinutes * 60 * 1000));
      
      // Check if shift ended during the gap
      if (stateManager.isShiftEnded()) {
        logger.success(0, 'shift', 'Shift time ended');
        break;
      }
    }
    
    logger.success(0, 'shift', `Shift ${shiftId} completed`);
  } finally {
    clearInterval(heartbeatInterval);
    lock.release();
  }
}