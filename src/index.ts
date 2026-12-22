import { loadConfig } from './config.js';
import { runSupervisor } from './supervisor.js';
import { generateMorningReport, formatMorningReport, saveMorningReport } from './report.js';
import { runWorker } from './worker.js';
import { join } from 'path';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] ?? 'start';
  
  const config = loadConfig();
  const runsDir = config.runsDir;
  
  switch (command) {
    case 'start': {
      console.log('Starting Mutant Night Shift...');
      console.log(`Target repo: ${config.targetRepo}`);
      console.log(`Shift hours: ${config.shiftHours}`);
      
      await runSupervisor({ config, runsDir });
      
      // Generate morning report
      const { readdirSync } = await import('fs');
      const entries = readdirSync(runsDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name)
        .sort()
        .reverse();
      
      if (entries.length > 0) {
        const report = generateMorningReport(runsDir, entries[0]);
        if (report) {
          console.log(formatMorningReport(report));
          saveMorningReport(report, runsDir);
        }
      }
      break;
    }
    
    case 'supervise': {
      await runSupervisor({ config, runsDir });
      break;
    }
    
    case 'worker': {
      await runWorker({ config, runsDir });
      break;
    }
    
    case 'status': {
      const { getStatus, printStatus } = await import('./status.js');
      const shiftId = args[1];
      const status = getStatus(runsDir, shiftId);
      printStatus(status);
      break;
    }
    
    case 'report': {
      const shiftId = args[1];
      if (!shiftId) {
        console.error('Usage: npm start report <shift-id>');
        process.exit(1);
      }
      const report = generateMorningReport(runsDir, shiftId);
      if (report) {
        console.log(formatMorningReport(report));
      } else {
        console.error(`No report found for shift ${shiftId}`);
        process.exit(1);
      }
      break;
    }
    
    default:
      console.error(`Unknown command: ${command}`);
      console.error('Usage: npm start [start|supervise|worker|status|report]');
      process.exit(1);
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});