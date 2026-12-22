import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface Config {
  targetRepo: string;
  targetTestCommand: string[];
  modelBaseUrl: string;
  modelName: string;
  modelApiKey: string;
  shiftHours: number;
  cycleGapMinutes: number;
  tirionTimeoutSeconds: number;
  tirionBin: string;
  worktreeBaseDir: string;
  runsDir: string;
  maxCycles: number;
}

function getEnv(key: string): string | undefined {
  const value = process.env[key];
  if (value !== undefined) return value;
  
  // Try loading from .env file
  const envPath = join(process.cwd(), '.env');
  if (existsSync(envPath)) {
    const content = readFileSync(envPath, 'utf-8');
    const lines = content.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#') || !trimmed.includes('=')) continue;
      const [k, ...vParts] = trimmed.split('=');
      if (k.trim() === key) {
        return vParts.join('=').trim();
      }
    }
  }
  return undefined;
}

function getRequiredEnv(key: string): string {
  const value = getEnv(key);
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function getOptionalEnv(key: string, defaultValue: string): string {
  return getEnv(key) ?? defaultValue;
}

function getOptionalNumber(key: string, defaultValue: number): number {
  const value = getEnv(key);
  if (!value) return defaultValue;
  const parsed = Number(value);
  if (isNaN(parsed)) return defaultValue;
  return parsed;
}

function parseTestCommand(value: string): string[] {
  try {
    return JSON.parse(value);
  } catch {
    return value.split(' ').filter(s => s.length > 0);
  }
}

export function loadConfig(): Config {
  const homeDir = process.env.HOME || process.env.USERPROFILE || '';
  const defaultTirionBin = join(homeDir, '.local', 'bin', 'tirion');
  const defaultWorktreeBaseDir = join(process.cwd(), 'mutant-night-shift-worktrees');
  const defaultRunsDir = join(process.cwd(), 'runs');
  
  return {
    targetRepo: getRequiredEnv('TARGET_REPO'),
    targetTestCommand: parseTestCommand(getRequiredEnv('TARGET_TEST_COMMAND')),
    modelBaseUrl: getRequiredEnv('MODEL_BASE_URL'),
    modelName: getRequiredEnv('MODEL_NAME'),
    modelApiKey: getRequiredEnv('MODEL_API_KEY'),
    shiftHours: getOptionalNumber('SHIFT_HOURS', 6.5),
    cycleGapMinutes: getOptionalNumber('CYCLE_GAP_MINUTES', 5),
    tirionTimeoutSeconds: getOptionalNumber('TIRION_TIMEOUT_SECONDS', 300),
    tirionBin: getOptionalEnv('TIRION_BIN', defaultTirionBin),
    worktreeBaseDir: getOptionalEnv('WORKTREE_BASE_DIR', defaultWorktreeBaseDir),
    runsDir: getOptionalEnv('RUNS_DIR', defaultRunsDir),
    maxCycles: getOptionalNumber('MAX_CYCLES', 0)
  };
}

export function redactSecrets(text: string, config: Config): string {
  let result = text;
  // Redact API key
  if (config.modelApiKey) {
    result = result.replaceAll(config.modelApiKey, '[REDACTED]');
  }
  // Redact tirion binary path
  if (config.tirionBin) {
    result = result.replaceAll(config.tirionBin, '[TIRION_BIN]');
  }
  return result;
}