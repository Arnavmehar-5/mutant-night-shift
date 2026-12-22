import { getStatus, printStatus } from './status.js';
import { join } from 'path';

const runsDir = join(process.cwd(), 'runs');
const shiftId = process.argv[2];

const status = getStatus(runsDir, shiftId);
printStatus(status);