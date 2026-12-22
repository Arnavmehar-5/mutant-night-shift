import { mkdirSync } from 'fs';
import type { Config } from './config.js';
import { ShiftLogger, generateShiftId } from './log.js';
import { latestShiftId } from './report.js';
import { ShiftLock } from './lock.js';
import { StateManager } from './state.js';
import { runCycle, type CycleDeps } from './cycle.js';

function chooseShift(runsDir: string): { shiftId: string; continued: boolean } {
  const previous = latestShiftId(runsDir);
  if (previous) {
    const stateManager = new StateManager(runsDir, previous);
    const state = stateManager.load();
    if (state && !state.finished) {
      return { shiftId: previous, continued: true };
    }
  }
  return { shiftId: generateShiftId(), continued: false };
}

function nextCycle(state: StateManager): number {
  const current = state.getCurrentCycle();
  if (current > 0 && !state.hasResult(current)) {
    return current;
  }
  return state.incrementCycle();
}

function isOver(config: Config, state: StateManager): boolean {
  const current = state.getCurrentCycle();
  if (current > 0 && !state.hasResult(current)) {
    return false;
  }
  return state.isShiftEnded() || (config.maxCycles > 0 && current >= config.maxCycles);
}

async function pause(config: Config, state: StateManager): Promise<void> {
  const endTime = state.getEndTime();
  if (endTime === null) {
    return;
  }
  const timeLeft = endTime.getTime() - Date.now();
  const gapMs = config.cycleGapMinutes * 60000;
  const waitMs = Math.min(gapMs, timeLeft > 0 ? timeLeft : 0);
  if (waitMs > 0) {
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
}

export async function runWorker(config: Config): Promise<string> {
  const runsDir = config.runsDir;
  mkdirSync(runsDir, { recursive: true });

  const { shiftId, continued } = chooseShift(runsDir);

  const lock = new ShiftLock(runsDir, shiftId);
  if (!lock.acquire()) {
    throw new Error('Another shift is running');
  }

  const stateManager = new StateManager(runsDir, shiftId);
  const logger = new ShiftLogger(runsDir, shiftId);

  if (continued) {
    logger.resume(0, 'shift', `Continued shift ${shiftId}`);
  } else {
    stateManager.createInitial(shiftId, config.shiftHours);
    logger.startStep(0, 'shift', `Started shift ${shiftId} for ${config.shiftHours} hours`);
  }

  const heartbeatInterval = setInterval(() => {
    lock.heartbeat();
  }, 30000);

  try {
    while (!isOver(config, stateManager)) {
      const cycleId = nextCycle(stateManager);
      logger.startStep(cycleId, 'cycle', `Started cycle ${cycleId}`);

      const deps: CycleDeps = {
        config,
        logger,
        state: stateManager,
        shiftId
      };

      await runCycle(deps, cycleId);

      if (!isOver(config, stateManager)) {
        await pause(config, stateManager);
      }
    }

    stateManager.markFinished();
    logger.success(0, 'shift', 'Shift finished');
    return shiftId;
  } finally {
    clearInterval(heartbeatInterval);
    lock.release();
  }
}