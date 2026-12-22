import { mkdirSync } from 'fs';
import { Config, getRunsDir } from './config.js';
import { ShiftLogger } from './log.js';
import { ShiftLock } from './lock.js';
import { StateManager } from './state.js';
import { runCycle, CycleDeps } from './cycle.js';
import { generateShiftId, latestShiftId } from './log.js';

export async function runWorker(config: Config): Promise<string> {
  const runsDir = getRunsDir();
  mkdirSync(runsDir, { recursive: true });

  const previous = latestShiftId(runsDir);
  let shiftId: string;
  let stateManager: StateManager;

  if (previous) {
    stateManager = new StateManager(runsDir, previous);
    const state = stateManager.load();
    if (state && !state.finished) {
      shiftId = previous;
    } else {
      shiftId = generateShiftId();
    }
  } else {
    shiftId = generateShiftId();
  }

  const lock = new ShiftLock(runsDir, shiftId);
  if (!lock.acquire()) {
    throw new Error('Another shift is running');
  }

  stateManager = new StateManager(runsDir, shiftId);
  const logger = new ShiftLogger(runsDir, shiftId);

  let currentCycle = 0;
  let state = stateManager.load();

  if (state && !state.finished) {
    currentCycle = state.currentCycle;
    logger.resume(0, 'shift', `Continued shift ${shiftId}`);
  } else {
    state = stateManager.createInitial(shiftId, config.shiftHours);
    currentCycle = 0;
    logger.startStep(0, 'shift', `Started shift ${shiftId}`);
  }

  const heartbeatInterval = setInterval(() => {
    lock.heartbeat();
  }, 30000);

  try {
    while (true) {
      if (stateManager.isShiftEnded()) {
        break;
      }
      if (config.maxCycles > 0 && currentCycle >= config.maxCycles && stateManager.hasResult(currentCycle)) {
        break;
      }

      let cycleId: number;
      if (currentCycle > 0 && !stateManager.hasResult(currentCycle)) {
        cycleId = currentCycle;
      } else {
        cycleId = stateManager.incrementCycle();
        currentCycle = cycleId;
      }

      logger.startStep(cycleId, 'cycle', `Started cycle ${cycleId}`);

      const deps: CycleDeps = {
        config,
        logger,
        state: stateManager,
        shiftId
      };

      await runCycle(deps, cycleId);

      state = stateManager.load();
      if (!state) break;

      if (stateManager.isShiftEnded()) {
        break;
      }
      if (config.maxCycles > 0 && currentCycle >= config.maxCycles && stateManager.hasResult(currentCycle)) {
        break;
      }

      const endTime = new Date(state.endTime).getTime();
      const now = Date.now();
      const timeLeft = endTime - now;
      const gapMs = config.cycleGapMinutes * 60000;
      const waitMs = Math.min(gapMs, timeLeft > 0 ? timeLeft : 0);

      if (waitMs > 0) {
        await new Promise(resolve => setTimeout(resolve, waitMs));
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