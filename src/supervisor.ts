import { Config } from './config.js';
import { ShiftLogger, generateShiftId } from './log.js';
import { ShiftLock } from './lock.js';
import { StateManager } from './state.js';
import { runShift } from './shift.js';
import { join } from 'path';

export interface SupervisorOptions {
  config: Config;
  runsDir: string;
  maxRestarts?: number;
}

export async function runSupervisor(options: SupervisorOptions): Promise<void> {
  const { config, runsDir, maxRestarts = 10 } = options;
  let restarts = 0;
  let lastShiftId: string | null = null;
  
  while (restarts < maxRestarts) {
    try {
      // Check if there's an existing shift to resume
      const { readdirSync, existsSync } = await import('fs');
      const runsEntries = readdirSync(runsDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name)
        .sort()
        .reverse();
      
      let shiftId: string | undefined;
      let resume = false;
      
      if (runsEntries.length > 0) {
        const latestShift = runsEntries[0];
        const stateManager = new StateManager(runsDir, latestShift);
        const state = stateManager.load();
        
        if (state && !stateManager.isShiftEnded()) {
          // Check if lock is stale (dead process)
          const lock = new ShiftLock(runsDir, latestShift);
          if (!lock.isHeld()) {
            shiftId = latestShift;
            resume = true;
            lastShiftId = latestShift;
          }
        }
      }
      
      if (!shiftId) {
        shiftId = generateShiftId();
      }
      
      await runShift({ config, runsDir, shiftId, resume });
      
      // Shift completed normally
      break;
      
    } catch (error) {
      restarts++;
      console.error(`Supervisor: Shift crashed (restart ${restarts}/${maxRestarts}):`, error);
      
      if (restarts >= maxRestarts) {
        console.error('Supervisor: Max restarts reached, giving up');
        throw error;
      }
      
      // Wait before restart
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}