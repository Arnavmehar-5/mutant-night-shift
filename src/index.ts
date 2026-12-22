import { loadConfig, getRunsDir } from './config.js';
import { runSupervisor } from './supervisor.js';
import { runWorker } from './worker.js';
import { runPlugTest } from './plug-test.js';
import { generateMorningReport, formatMorningReport, saveMorningReport, latestShiftId } from './report.js';
import { getStatus, printStatus } from './status.js';

async function work(): Promise<void> {
  const config = loadConfig();
  const shiftId = await runWorker(config);
  const report = generateMorningReport(config.runsDir, shiftId);
  if (report) {
    saveMorningReport(report, config.runsDir);
    console.log(formatMorningReport(report));
  }
}

function showReport(shiftId?: string): void {
  const runsDir = getRunsDir();
  const id = shiftId ?? latestShiftId(runsDir);
  if (id === null) {
    console.error('No shift found');
    process.exitCode = 1;
    return;
  }
  const report = generateMorningReport(runsDir, id);
  if (report) {
    console.log(formatMorningReport(report));
  } else {
    console.error(`No report found for shift ${id}`);
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'worker';

  switch (command) {
    case 'worker': {
      await work();
      break;
    }
    case 'supervise': {
      process.exitCode = await runSupervisor(getRunsDir());
      break;
    }
    case 'status': {
      printStatus(getStatus(getRunsDir(), process.argv[3]));
      break;
    }
    case 'report': {
      showReport(process.argv[3]);
      break;
    }
    case 'plug-test': {
      process.exitCode = await runPlugTest(getRunsDir(), loadConfig().targetRepo);
      break;
    }
    default: {
      console.error(`Unknown command: ${command}`);
      console.error('Usage: npm start [worker|supervise|status|report|plug-test]');
      process.exitCode = 1;
    }
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});