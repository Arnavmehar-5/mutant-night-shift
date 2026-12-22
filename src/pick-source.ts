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

function isSourceFile(filePath: string): boolean {
  // Must be a source file extension
  const sourceExtensions = ['.ts', '.js', '.tsx', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
  const hasSourceExt = sourceExtensions.some(ext => filePath.endsWith(ext));
  if (!hasSourceExt) return false;
  
  // Must not match exclude patterns
  return !EXCLUDE_PATTERNS.some(pattern => pattern.test(filePath));
}

export function pickSourceFile(repoPath: string, cycleId: number): string | null {
  // Get all tracked files
  const result = runGit(['ls-files'], repoPath);
  if (!result.success) {
    return null;
  }
  
  const allFiles = result.stdout.trim().split('\n').filter(f => f.length > 0);
  
  // Filter to source files only
  const sourceFiles = allFiles.filter(isSourceFile);
  
  if (sourceFiles.length === 0) {
    return null;
  }
  
  // Sort for deterministic rotation
  sourceFiles.sort();
  
  // Rotate by cycleId
  const index = cycleId % sourceFiles.length;
  const selectedFile = sourceFiles[index];
  
  // Check file size - read and limit to 12000 chars
  const fullPath = join(repoPath, selectedFile);
  if (!existsSync(fullPath)) {
    return null;
  }
  
  const content = readFileSync(fullPath, 'utf-8');
  if (content.length > 12000) {
    // File too large, try next file
    for (let i = 1; i < sourceFiles.length; i++) {
      const nextIndex = (index + i) % sourceFiles.length;
      const nextFile = sourceFiles[nextIndex];
      const nextPath = join(repoPath, nextFile);
      if (existsSync(nextPath)) {
        const nextContent = readFileSync(nextPath, 'utf-8');
        if (nextContent.length <= 12000) {
          return nextFile;
        }
      }
    }
    return null;
  }
  
  return selectedFile;
}