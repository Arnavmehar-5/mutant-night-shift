import { runGit } from './git.js';
import { join } from 'path';
import { readFileSync, existsSync } from 'fs';

const EXCLUDE_PATTERNS = [
  /\.test\.(ts|js|tsx|jsx|mjs|cjs|mts)$/,
  /\.spec\.(ts|js|tsx|jsx|mjs|cjs|mts)$/,
  /^test\//,
  /^tests\//,
  /^__tests__\//,
  /\/test\//,
  /\/tests\//,
  /\/__tests__\//,
  /\.d\.ts$/,
  /\.config\./,
  /\.json$/,
  /\.md$/,
  /\.txt$/,
  /\.yml$/,
  /\.yaml$/,
  /package-lock\.json$/,
  /yarn\.lock$/,
  /pnpm-lock\.yaml$/,
];

const SOURCE_EXTENSIONS = ['.ts', '.js', '.tsx', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];

function hasSourceExtension(filePath: string): boolean {
  return SOURCE_EXTENSIONS.some(ext => filePath.endsWith(ext));
}

function matchesExcludePattern(filePath: string): boolean {
  return EXCLUDE_PATTERNS.some(pattern => pattern.test(filePath));
}

function isSourceFile(filePath: string): boolean {
  return hasSourceExtension(filePath) && !matchesExcludePattern(filePath);
}

function stripTrailingSlashes(path: string): string {
  while (path.endsWith('/')) {
    path = path.slice(0, -1);
  }
  return path;
}

function matchesSourceDir(filePath: string, sourceDir: string): boolean {
  if (!sourceDir) return true;
  const prefix = stripTrailingSlashes(sourceDir) + '/';
  return filePath.startsWith(prefix);
}

function isValidSize(filePath: string, repoPath: string): boolean {
  const fullPath = join(repoPath, filePath);
  if (!existsSync(fullPath)) return false;
  const content = readFileSync(fullPath, 'utf-8');
  return content.length >= 20 && content.length <= 12000;
}

export function listSourceFiles(repoPath: string, sourceDir = ''): string[] {
  const result = runGit(['ls-files'], repoPath);
  if (!result.success) return [];

  const allFiles = result.stdout.trim().split('\n').filter(f => f.length > 0);

  return allFiles
    .filter(isSourceFile)
    .filter(f => matchesSourceDir(f, sourceDir))
    .filter(f => isValidSize(f, repoPath))
    .sort((a, b) => a.localeCompare(b));
}

export function pickSourceFile(repoPath: string, cycleId: number, sourceDir = ''): string | null {
  const filteredFiles = listSourceFiles(repoPath, sourceDir);

  if (filteredFiles.length === 0) return null;

  const index = (cycleId - 1) % filteredFiles.length;
  return filteredFiles[index];
}